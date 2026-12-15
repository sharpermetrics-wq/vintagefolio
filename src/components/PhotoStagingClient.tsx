'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  GripVertical,
  Images,
  Info,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  Split,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { resizeImageToJpeg } from '@/lib/image-resize';
import { deletePhotoObjects, uploadPhotoObjects } from '@/lib/photo-upload';
import {
  MAX_PHOTOS_PER_ITEM,
  canAddPhotosToGroup,
  computeNextItemNumber,
  getCaptureTimestampMs,
  groupPhotosByCaptureTime,
  movePhotoLeft,
  movePhotoRight,
  removePhotoAndEnsureCover,
  reorderPhotos,
  setCoverPhoto,
  validateStagingFile,
} from '@/lib/staging';
import {
  InventoryItem,
  isResearchResult,
  ItemPhoto,
  StagedPhoto,
} from '@/lib/types';
import { cn, computeContentHash } from '@/lib/utils';
import { isUnderFloor } from '@/lib/research';
import type { WorkspaceContext } from '@/lib/workspace';
import { useResearchRunner } from '@/lib/use-research-runner';
import { HangTag } from './HangTag';

export type AnalyzeDepth = 'fast' | 'detailed';

interface PhotoStagingClientProps {
  initialStagedPhotos: StagedPhoto[];
  initialStagedItems: InventoryItem[];
  initialNextItemNumber: string;
  userEmail?: string | null;
  isConfigured: boolean;
  ledgerId: string;
  workspace: WorkspaceContext;
  onAnalyze?: (itemIds: string[], depth: AnalyzeDepth) => void | Promise<void>;
}

interface UploadTask {
  id: string;
  file: File;
  previewUrl: string;
  capturedAtIso: string;
  status: 'resizing' | 'uploading' | 'error';
  progress: number;
  error?: string;
}

interface RejectedFile {
  id: string;
  reason: string;
}

type DragPayload =
  | { source: 'unsorted'; photoId: string }
  | { source: 'group'; itemId: string; photoId: string; index: number };

function emitStagedCount(count: number) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('vintagefolio:staged-count-changed', {
        detail: { count },
      })
    );
  }
}

function formatClusterTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-CA', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function PhotoStagingClient({
  initialStagedPhotos,
  initialStagedItems,
  initialNextItemNumber,
  userEmail,
  isConfigured,
  ledgerId,
  workspace,
  onAnalyze,
}: PhotoStagingClientProps) {
  const [stagedPhotos, setStagedPhotos] = useState<StagedPhoto[]>(initialStagedPhotos);
  const [stagedItems, setStagedItems] = useState<InventoryItem[]>(initialStagedItems);
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const [rejections, setRejections] = useState<RejectedFile[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [depth, setDepth] = useState<AnalyzeDepth>('fast');
  const [dragOverZone, setDragOverZone] = useState(false);
  const [dragOverItemId, setDragOverItemId] = useState<string | null>(null);
  const [dragPayload, setDragPayload] = useState<DragPayload | null>(null);
  const [groupMessages, setGroupMessages] = useState<Record<string, string>>({});
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const {
    jobsById: researchJobsById,
    isRunning: researchRunning,
    enqueueError: researchEnqueueError,
    startResearch,
    getLatestJobForItem,
  } = useResearchRunner({
    onJobDone: (job) => {
      const r = job.result;
      if (!isResearchResult(r)) return;
      setStagedItems((prev) =>
        prev.map((it) => {
          if (it.id !== job.item_id) return it;
          return {
            ...it,
            title: it.title.trim() ? it.title : r.description.slice(0, 80),
            description: r.description,
            assigned_aesthetic: r.assigned_aesthetic,
            aesthetic_auto: r.assigned_aesthetic,
            analysis_background: r.background,
            analysis_estimated_price: r.estimatedPrice,
            analysis_time_frame: r.timeFrame,
            analysis_rating: r.rating,
            analysis_profit_potential: r.profitPotential,
            analysis_recommended_platform: r.recommendedPlatform,
          };
        })
      );
    },
  });

  const desktopInputRef = useRef<HTMLInputElement>(null);
  const groupFileInputRef = useRef<HTMLInputElement>(null);
  const targetGroupIdRef = useRef<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2800);
  };

  useEffect(() => {
    emitStagedCount(stagedPhotos.length);
  }, [stagedPhotos.length]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const timeClusters = useMemo(() => {
    const withMs = stagedPhotos.map((p) => ({
      ...p,
      capturedAtMs: new Date(p.captured_at).getTime() || 0,
    }));
    return groupPhotosByCaptureTime(withMs);
  }, [stagedPhotos]);

  const uploadSingleTask = async (task: UploadTask) => {
    if (!isConfigured || !isSupabaseConfigured()) {
      setUploads((prev) =>
        prev.map((u) =>
          u.id === task.id
            ? {
                ...u,
                status: 'error',
                progress: 0,
                error: 'Supabase is not configured.',
              }
            : u
        )
      );
      return;
    }

    setUploads((prev) =>
      prev.map((u) =>
        u.id === task.id
          ? { ...u, status: 'resizing', progress: 20, error: undefined }
          : u
      )
    );

    try {
      const { blob } = await resizeImageToJpeg(task.file, 1600, 0.85);
      const localPreviewUrl = URL.createObjectURL(blob);

      setUploads((prev) =>
        prev.map((u) =>
          u.id === task.id
            ? { ...u, status: 'uploading', progress: 55, previewUrl: localPreviewUrl }
            : u
        )
      );

      const { path, thumbPath } = await uploadPhotoObjects(ledgerId, { scope: 'staging' }, blob);
      const supabase = createClient();

      setUploads((prev) =>
        prev.map((u) => (u.id === task.id ? { ...u, progress: 85 } : u))
      );

      const { data: inserted, error: insertError } = await supabase
        .from('staged_photos')
        .insert({
          ledger_id: ledgerId,
          storage_path: path,
          thumb_path: thumbPath,
          original_filename: task.file.name,
          captured_at: task.capturedAtIso,
          created_by: userEmail ?? null,
        })
        .select('*')
        .single();

      if (insertError || !inserted) {
        await deletePhotoObjects([path, thumbPath]);
        throw new Error(insertError?.message || 'Failed to save staged photo');
      }

      const createdPhoto: StagedPhoto = {
        ...(inserted as StagedPhoto),
        signed_url: localPreviewUrl,
        thumb_url: localPreviewUrl,
      };

      setStagedPhotos((prev) => [...prev, createdPhoto]);
      setUploads((prev) => prev.filter((u) => u.id !== task.id));
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Upload failed — try again';
      setUploads((prev) =>
        prev.map((u) =>
          u.id === task.id
            ? { ...u, status: 'error', progress: 0, error: message }
            : u
        )
      );
    }
  };

  const enqueueFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const newRejections: RejectedFile[] = [];
    const newTasks: UploadTask[] = [];

    for (const file of files) {
      const validation = validateStagingFile(file);
      if (!validation.ok) {
        newRejections.push({
          id: crypto.randomUUID(),
          reason: validation.reason,
        });
        continue;
      }

      const capturedMs = await getCaptureTimestampMs(file);
      newTasks.push({
        id: crypto.randomUUID(),
        file,
        previewUrl: URL.createObjectURL(file),
        capturedAtIso: new Date(capturedMs).toISOString(),
        status: 'resizing',
        progress: 10,
      });
    }

    if (newRejections.length > 0) {
      setRejections((prev) => [...newRejections, ...prev]);
    }

    if (newTasks.length > 0) {
      setUploads((prev) => [...prev, ...newTasks]);
      for (const task of newTasks) {
        void uploadSingleTask(task);
      }
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      void enqueueFiles(files);
    }
    e.target.value = '';
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleClusterSelection = (clusterIds: string[]) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected = clusterIds.every((id) => next.has(id));
      if (allSelected) {
        for (const id of clusterIds) next.delete(id);
      } else {
        for (const id of clusterIds) next.add(id);
      }
      return next;
    });
  };

  const deleteStagedPhoto = async (photoId: string) => {
    const previous = stagedPhotos;
    setStagedPhotos((prev) => prev.filter((p) => p.id !== photoId));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(photoId);
      return next;
    });

    if (!isConfigured || !isSupabaseConfigured()) return;

    const supabase = createClient();
    const { error } = await supabase
      .from('staged_photos')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', photoId);

    if (error) {
      setStagedPhotos(previous);
      showToast('Could not remove photo. Try again.');
    }
  };

  const deleteStagedPhotos = async (ids: string[]) => {
    if (ids.length === 0 || busyAction) return;
    if (!window.confirm(`Delete ${ids.length} ${ids.length === 1 ? 'photo' : 'photos'}? This can't be undone.`)) return;
    const idSet = new Set(ids);
    const previous = stagedPhotos;
    setBusyAction('delete-photos');
    setStagedPhotos((prev) => prev.filter((p) => !idSet.has(p.id)));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
    try {
      if (!isConfigured || !isSupabaseConfigured()) return;
      const supabase = createClient();
      const now = new Date().toISOString();
      for (let i = 0; i < ids.length; i += 100) {
        const { error } = await supabase
          .from('staged_photos')
          .update({ deleted_at: now })
          .in('id', ids.slice(i, i + 100));
        if (error) throw new Error(error.message);
      }
      showToast(`Deleted ${ids.length} ${ids.length === 1 ? 'photo' : 'photos'}.`);
    } catch {
      setStagedPhotos(previous);
      showToast('Could not delete photos. Try again.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveStagedItem = async (itemId: string) => {
    const item = stagedItems.find((i) => i.id === itemId);
    if (!item) return;
    if (!window.confirm(`Remove ${item.item_number}${item.title ? ` (${item.title})` : ''} and its photos?`)) return;
    const previous = stagedItems;
    setStagedItems((prev) => prev.filter((i) => i.id !== itemId));
    if (!isConfigured || !isSupabaseConfigured()) return;
    const supabase = createClient();
    const now = new Date().toISOString();
    const { error } = await supabase
      .from('items')
      .update({ deleted_at: now, updated_by: userEmail ?? null })
      .eq('id', itemId);
    if (error) {
      setStagedItems(previous);
      showToast('Could not remove item. Try again.');
      return;
    }
    await supabase.from('item_photos').update({ deleted_at: now }).eq('item_id', itemId);
    showToast(`Removed ${item.item_number}.`);
  };

  const handleMakeItem = async () => {
    if (selectedIds.size === 0 || busyAction) return;

    const capCheck = canAddPhotosToGroup(0, selectedIds.size, MAX_PHOTOS_PER_ITEM);
    if (capCheck.rejected > 0) {
      showToast(`Max ${MAX_PHOTOS_PER_ITEM} photos per item (${selectedIds.size} selected).`);
      return;
    }

    if (!isConfigured || !isSupabaseConfigured()) {
      showToast('Supabase is not configured.');
      return;
    }

    const pickedPhotos = stagedPhotos.filter((p) => selectedIds.has(p.id));
    if (pickedPhotos.length === 0) return;

    setBusyAction('make-item');
    try {
      const supabase = createClient();
      const nextNumber = computeNextItemNumber([
        initialNextItemNumber.replace(/\d+$/, (m) =>
          String(Math.max(0, Number(m) - 1)).padStart(3, '0')
        ),
        ...stagedItems.map((i) => i.item_number),
      ], workspace.sku_prefix);

      const payloadBase = {
        ledger_id: ledgerId,
        item_number: nextNumber,
        title: '',
        description: '',
        date_listed: new Date().toISOString().slice(0, 10),
        purchase_price: null,
        asking_price: null,
        status: 'unsold' as const,
        staged: true,
        storage_location: '',
        condition_notes: '',
        assigned_aesthetic: null,
        created_by: userEmail ?? null,
        updated_by: userEmail ?? null,
      };
      const content_hash = await computeContentHash(payloadBase);

      const { data: createdItem, error: itemError } = await supabase
        .from('items')
        .insert({ ...payloadBase, content_hash })
        .select('*')
        .single();

      if (itemError || !createdItem) {
        throw new Error(itemError?.message || 'Failed to create item');
      }

      const photoRows = pickedPhotos.map((p, idx) => ({
        item_id: createdItem.id,
        ledger_id: ledgerId,
        storage_path: p.storage_path,
        thumb_path: p.thumb_path ?? null,
        sort_order: idx,
        is_cover: idx === 0,
        kind: 'original' as const,
      }));

      const { data: insertedPhotos, error: photosError } = await supabase
        .from('item_photos')
        .insert(photoRows)
        .select('*');

      if (photosError || !insertedPhotos) {
        throw new Error(photosError?.message || 'Failed to attach photos');
      }

      const signedByPath = new Map(
        pickedPhotos.map((p) => [p.storage_path, p.signed_url])
      );
      const thumbByPath = new Map(pickedPhotos.map((p) => [p.storage_path, p.thumb_url]));
      const hydratedPhotos: ItemPhoto[] = (insertedPhotos as ItemPhoto[])
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((p) => ({
          ...p,
          signed_url: signedByPath.get(p.storage_path),
          thumb_url: thumbByPath.get(p.storage_path),
        }));

      await supabase
        .from('staged_photos')
        .update({ deleted_at: new Date().toISOString() })
        .in(
          'id',
          pickedPhotos.map((p) => p.id)
        );

      const newItem: InventoryItem = {
        ...(createdItem as InventoryItem),
        listed_on: [],
        photos: hydratedPhotos,
      };

      setStagedItems((prev) => [...prev, newItem]);
      setStagedPhotos((prev) => prev.filter((p) => !selectedIds.has(p.id)));
      setSelectedIds(new Set());
      showToast(`${nextNumber} created with ${pickedPhotos.length} photos.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create item');
    } finally {
      setBusyAction(null);
    }
  };

  const saveGroupTitle = async (itemId: string, nextTitle: string) => {
    setStagedItems((prev) =>
      prev.map((item) =>
        item.id === itemId ? { ...item, title: nextTitle } : item
      )
    );
    if (!isConfigured || !isSupabaseConfigured()) return;

    const supabase = createClient();
    await supabase
      .from('items')
      .update({ title: nextTitle.trim(), updated_by: userEmail ?? null })
      .eq('id', itemId);
  };

  const persistPhotoOrderAndCover = async (
    itemId: string,
    nextPhotos: ItemPhoto[]
  ) => {
    const normalized = nextPhotos.map((p, idx) => ({
      ...p,
      sort_order: idx,
    }));

    setStagedItems((prev) =>
      prev.map((item) =>
        item.id === itemId ? { ...item, photos: normalized } : item
      )
    );

    if (!isConfigured || !isSupabaseConfigured()) return;

    const supabase = createClient();
    await Promise.all(
      normalized.map((p) =>
        supabase
          .from('item_photos')
          .update({ sort_order: p.sort_order, is_cover: p.is_cover })
          .eq('id', p.id)
      )
    );
  };

  const handleReorderInGroup = async (
    itemId: string,
    fromIndex: number,
    toIndex: number
  ) => {
    const item = stagedItems.find((i) => i.id === itemId);
    if (!item?.photos) return;
    const reordered = reorderPhotos(item.photos, fromIndex, toIndex);
    if (reordered === item.photos) return;
    await persistPhotoOrderAndCover(itemId, reordered);
  };

  const handleMoveLeft = async (itemId: string, index: number) => {
    const item = stagedItems.find((i) => i.id === itemId);
    if (!item?.photos) return;
    const moved = movePhotoLeft(item.photos, index);
    if (moved === item.photos) return;
    await persistPhotoOrderAndCover(itemId, moved);
  };

  const handleMoveRight = async (itemId: string, index: number) => {
    const item = stagedItems.find((i) => i.id === itemId);
    if (!item?.photos) return;
    const moved = movePhotoRight(item.photos, index);
    if (moved === item.photos) return;
    await persistPhotoOrderAndCover(itemId, moved);
  };

  const handleMakeCover = async (itemId: string, photoId: string) => {
    const item = stagedItems.find((i) => i.id === itemId);
    if (!item?.photos) return;
    const updated = setCoverPhoto(item.photos, photoId);
    await persistPhotoOrderAndCover(itemId, updated);
    showToast('Cover photo updated');
  };

  const handleRemoveFromGroup = async (itemId: string, photoId: string) => {
    const item = stagedItems.find((i) => i.id === itemId);
    if (!item?.photos) return;
    const target = item.photos.find((p) => p.id === photoId);
    if (!target) return;

    const remaining = removePhotoAndEnsureCover(item.photos, photoId).map(
      (p, idx) => ({ ...p, sort_order: idx })
    );

    setStagedItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, photos: remaining } : it))
    );
    setGroupMessages((prev) => {
      const next = { ...prev };
      delete next[itemId];
      return next;
    });

    if (!isConfigured || !isSupabaseConfigured()) return;

    const supabase = createClient();
    await supabase
      .from('item_photos')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', photoId);

    await Promise.all(
      remaining.map((p) =>
        supabase
          .from('item_photos')
          .update({ sort_order: p.sort_order, is_cover: p.is_cover })
          .eq('id', p.id)
      )
    );

    const { data: restored } = await supabase
      .from('staged_photos')
      .insert({
        ledger_id: ledgerId,
        storage_path: target.storage_path,
        thumb_path: target.thumb_path ?? null,
        original_filename: '',
        captured_at: target.created_at,
        created_by: userEmail ?? null,
      })
      .select('*')
      .single();

    if (restored) {
      setStagedPhotos((prev) => [
        ...prev,
        { ...(restored as StagedPhoto), signed_url: target.signed_url, thumb_url: target.thumb_url },
      ]);
    }
  };

  const handleSplitGroup = async (itemId: string) => {
    const item = stagedItems.find((i) => i.id === itemId);
    if (!item) return;

    const groupPhotos = item.photos ?? [];
    setStagedItems((prev) => prev.filter((i) => i.id !== itemId));

    if (!isConfigured || !isSupabaseConfigured()) return;

    const supabase = createClient();
    if (groupPhotos.length > 0) {
      const { data: restoredRows } = await supabase
        .from('staged_photos')
        .insert(
          groupPhotos.map((p) => ({
            ledger_id: ledgerId,
            storage_path: p.storage_path,
            thumb_path: p.thumb_path ?? null,
            original_filename: '',
            captured_at: p.created_at,
            created_by: userEmail ?? null,
          }))
        )
        .select('*');

      if (restoredRows) {
        const urlByPath = new Map(
          groupPhotos.map((p) => [p.storage_path, p.signed_url])
        );
        const thumbUrlByPath = new Map(groupPhotos.map((p) => [p.storage_path, p.thumb_url]));
        setStagedPhotos((prev) => [
          ...prev,
          ...(restoredRows as StagedPhoto[]).map((r) => ({
            ...r,
            signed_url: urlByPath.get(r.storage_path),
            thumb_url: thumbUrlByPath.get(r.storage_path),
          })),
        ]);
      }

      await supabase
        .from('item_photos')
        .update({ deleted_at: new Date().toISOString() })
        .in(
          'id',
          groupPhotos.map((p) => p.id)
        );
    }

    await supabase
      .from('items')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', itemId);

    showToast(`${item.item_number} returned to Unsorted`);
  };

  const addStagedPhotosToItem = async (
    itemId: string,
    photosToAdd: StagedPhoto[]
  ) => {
    const item = stagedItems.find((i) => i.id === itemId);
    if (!item) return;
    const currentPhotos = item.photos ?? [];
    const cap = canAddPhotosToGroup(currentPhotos.length, photosToAdd.length);

    if (cap.message) {
      setGroupMessages((prev) => ({ ...prev, [itemId]: cap.message! }));
    } else {
      setGroupMessages((prev) => {
        const next = { ...prev };
        delete next[itemId];
        return next;
      });
    }

    if (cap.allowed === 0) return;

    const accepted = photosToAdd.slice(0, cap.allowed);
    if (!isConfigured || !isSupabaseConfigured()) return;

    const supabase = createClient();
    const startOrder = currentPhotos.length;
    const hasCover = currentPhotos.some((p) => p.is_cover);

    const { data: inserted, error } = await supabase
      .from('item_photos')
      .insert(
        accepted.map((p, idx) => ({
          item_id: itemId,
          ledger_id: ledgerId,
          storage_path: p.storage_path,
          thumb_path: p.thumb_path ?? null,
          sort_order: startOrder + idx,
          is_cover: !hasCover && idx === 0,
          kind: 'original' as const,
        }))
      )
      .select('*');

    if (error || !inserted) {
      showToast('Could not add photos to item.');
      return;
    }

    const urlByPath = new Map(accepted.map((p) => [p.storage_path, p.signed_url]));
    const thumbUrlByPath = new Map(accepted.map((p) => [p.storage_path, p.thumb_url]));
    const hydrated: ItemPhoto[] = (inserted as ItemPhoto[]).map((p) => ({
      ...p,
      signed_url: urlByPath.get(p.storage_path),
      thumb_url: thumbUrlByPath.get(p.storage_path),
    }));

    await supabase
      .from('staged_photos')
      .update({ deleted_at: new Date().toISOString() })
      .in(
        'id',
        accepted.map((p) => p.id)
      );

    setStagedItems((prev) =>
      prev.map((it) =>
        it.id === itemId
          ? { ...it, photos: [...(it.photos ?? []), ...hydrated] }
          : it
      )
    );
    const acceptedIds = new Set(accepted.map((p) => p.id));
    setStagedPhotos((prev) => prev.filter((p) => !acceptedIds.has(p.id)));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of acceptedIds) next.delete(id);
      return next;
    });
  };

  const handleGroupAddSlotClick = (itemId: string) => {
    if (selectedIds.size > 0) {
      const picked = stagedPhotos.filter((p) => selectedIds.has(p.id));
      if (picked.length > 0) {
        void addStagedPhotosToItem(itemId, picked);
      }
      return;
    }
    targetGroupIdRef.current = itemId;
    groupFileInputRef.current?.click();
  };

  const handleGroupFileInput = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    const itemId = targetGroupIdRef.current;
    targetGroupIdRef.current = null;
    if (!itemId || files.length === 0) return;

    const item = stagedItems.find((i) => i.id === itemId);
    if (!item) return;

    const currentCount = item.photos?.length ?? 0;
    const cap = canAddPhotosToGroup(currentCount, files.length);
    if (cap.message) {
      setGroupMessages((prev) => ({ ...prev, [itemId]: cap.message! }));
    }
    if (cap.allowed === 0) return;

    const validFiles: File[] = [];
    for (const file of files.slice(0, cap.allowed)) {
      const v = validateStagingFile(file);
      if (!v.ok) {
        setRejections((prev) => [
          { id: crypto.randomUUID(), reason: v.reason },
          ...prev,
        ]);
      } else {
        validFiles.push(file);
      }
    }

    if (validFiles.length === 0 || !isConfigured || !isSupabaseConfigured()) {
      return;
    }

    const supabase = createClient();
    const added: ItemPhoto[] = [];

    for (let i = 0; i < validFiles.length; i += 1) {
      const file = validFiles[i];
      try {
        const { blob } = await resizeImageToJpeg(file, 1600, 0.85);
        const localUrl = URL.createObjectURL(blob);
        const uploadedObj = await uploadPhotoObjects(ledgerId, { itemId }, blob).catch(() => null);
        if (!uploadedObj) continue;
        const { path, thumbPath } = uploadedObj;

        const { data: row } = await supabase
          .from('item_photos')
          .insert({
            item_id: itemId,
            ledger_id: ledgerId,
            storage_path: path,
            thumb_path: thumbPath,
            sort_order: currentCount + added.length,
            is_cover: currentCount === 0 && added.length === 0,
            kind: 'original',
          })
          .select('*')
          .single();

        if (row) {
          added.push({ ...(row as ItemPhoto), signed_url: localUrl, thumb_url: localUrl });
        }
      } catch {
        showToast(`Failed to upload ${file.name}`);
      }
    }

    if (added.length > 0) {
      setStagedItems((prev) =>
        prev.map((it) =>
          it.id === itemId
            ? { ...it, photos: [...(it.photos ?? []), ...added] }
            : it
        )
      );
    }
  };

  const totalGroupedPhotos = stagedItems.reduce(
    (sum, item) => sum + (item.photos?.length ?? 0),
    0
  );

  return (
    <div className="py-4 lg:py-6">
      <header className="flex flex-wrap items-center gap-3 pb-4">
        <Link
          href="/"
          aria-label="Back to inventory"
          className="size-11 rounded-[8px] flex items-center justify-center text-ink-2 hover:bg-sunken active:bg-sunken active:opacity-70"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="font-display text-[26px] lg:text-[28px] font-medium text-ink flex-1 min-w-0">
          Add items
        </h1>
        <Link
          href="/add?manual=1"
          className="min-h-[44px] rounded-[8px] border border-line-strong bg-surface hover:bg-sunken px-3.5 inline-flex items-center text-[14px] font-medium text-ink"
        >
          Add details manually
        </Link>
      </header>

      <ol
        className="flex items-center gap-2 text-[13px] text-ink-3 pb-4"
        aria-label="Progress"
      >
        <li className="font-semibold text-ink">1 Photos</li>
        <li aria-hidden="true" className="w-4 h-px bg-line-strong" />
        <li className="font-semibold text-ink">2 Group</li>
        <li aria-hidden="true" className="w-4 h-px bg-line-strong" />
        <li>3 Analyze</li>
      </ol>

      <input
        ref={groupFileInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleGroupFileInput}
        className="sr-only"
        aria-hidden="true"
        tabIndex={-1}
      />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-8 items-start">
        <div className="min-w-0 space-y-6">
          {/* Mobile / Tablet Photo Sources */}
          <div className="grid grid-cols-2 gap-3 lg:hidden">
            <label className="min-h-[88px] rounded-[12px] bg-surface p-4 shadow-e1 border border-line flex flex-col items-start justify-center gap-1 cursor-pointer active:scale-[0.98] transition-transform">
              <Camera className="size-6 text-forest mb-1" strokeWidth={1.75} />
              <span className="font-semibold text-[15px] text-ink">Take photos</span>
              <span className="text-[13px] text-ink-3">Keep shooting</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleInputChange}
                className="sr-only"
              />
            </label>

            <label className="min-h-[88px] rounded-[12px] bg-surface p-4 shadow-e1 border border-line flex flex-col items-start justify-center gap-1 cursor-pointer active:scale-[0.98] transition-transform">
              <Images className="size-6 text-forest mb-1" strokeWidth={1.75} />
              <span className="font-semibold text-[15px] text-ink">
                Choose from phone
              </span>
              <span className="text-[13px] text-ink-3">Pick many at once</span>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleInputChange}
                className="sr-only"
              />
            </label>
          </div>

          {/* Desktop Drag & Drop Zone */}
          <div
            role="region"
            aria-label="Drop photos here or browse files"
            onDragOver={(e) => {
              if (!dragPayload) {
                e.preventDefault();
                setDragOverZone(true);
              }
            }}
            onDragLeave={() => setDragOverZone(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverZone(false);
              if (!dragPayload && e.dataTransfer.files.length > 0) {
                void enqueueFiles(e.dataTransfer.files);
              }
            }}
            className={cn(
              'hidden lg:grid place-items-center gap-2 text-center p-7 rounded-[20px] border-[1.5px] border-dashed transition-colors',
              dragOverZone
                ? 'bg-forest-tint border-forest ring-2 ring-forest'
                : 'bg-surface border-line-strong'
            )}
          >
            <Upload className="size-7 text-forest" strokeWidth={1.75} />
            <p className="font-display text-[20px] font-medium text-ink">
              Drop photos here
            </p>
            <p className="text-[14px] text-ink-3">
              JPG, PNG, WEBP · up to 25 MB each ·{' '}
              <button
                type="button"
                onClick={() => desktopInputRef.current?.click()}
                className="font-semibold text-forest underline underline-offset-2 cursor-pointer"
              >
                browse files
              </button>
              . Uploads go straight to private storage and survive refresh.
            </p>
            <input
              ref={desktopInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleInputChange}
              className="sr-only"
            />
          </div>

          {/* Per-file rejection messages */}
          {rejections.length > 0 && (
            <div
              role="alert"
              className="rounded-[12px] bg-crit-tint border border-crit/20 p-3.5 space-y-2"
            >
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-crit">
                  Some files could not be added
                </span>
                <button
                  type="button"
                  onClick={() => setRejections([])}
                  className="text-[12px] font-medium text-crit underline cursor-pointer"
                >
                  Clear all
                </button>
              </div>
              <ul className="space-y-1 text-[13px] text-crit">
                {rejections.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2">
                    <span>{r.reason}</span>
                    <button
                      type="button"
                      aria-label="Dismiss error"
                      onClick={() =>
                        setRejections((prev) => prev.filter((x) => x.id !== r.id))
                      }
                      className="size-7 rounded-[6px] flex items-center justify-center hover:bg-crit/10 cursor-pointer"
                    >
                      <X className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* In-flight / Failed uploads */}
          {uploads.length > 0 && (
            <section aria-label="Uploading photos" className="space-y-2">
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-[18px] font-medium text-ink">
                  Uploading
                </h2>
                <span className="text-[13px] text-ink-3 tabular-nums">
                  {uploads.length} in queue
                </span>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-6 gap-2">
                {uploads.map((task) => (
                  <div
                    key={task.id}
                    className="relative aspect-square rounded-[8px] overflow-hidden bg-sunken border border-line"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={task.previewUrl}
                      alt={task.file.name}
                      className="h-full w-full object-cover opacity-70"
                    />
                    {task.status !== 'error' ? (
                      <div className="absolute inset-x-1.5 bottom-1.5 rounded-[6px] bg-ink/85 px-2 py-1 text-[11px] font-medium text-paper">
                        <div className="flex items-center justify-between">
                          <span>
                            {task.status === 'resizing' ? 'Resizing…' : 'Uploading…'}
                          </span>
                          <span className="tabular-nums">{task.progress}%</span>
                        </div>
                        <div className="mt-1 h-1 w-full rounded-full bg-paper/25 overflow-hidden">
                          <div
                            className="h-full bg-buy transition-all duration-150"
                            style={{ width: `${task.progress}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="absolute inset-0 bg-ink/75 p-2 flex flex-col items-center justify-center gap-1.5 text-center">
                        <span className="text-[11px] font-medium text-paper line-clamp-2">
                          {task.error || 'Upload failed'}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void uploadSingleTask(task)}
                            className="min-h-[30px] px-2.5 rounded-[6px] bg-paper text-ink text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="size-3" />
                            Retry
                          </button>
                          <button
                            type="button"
                            aria-label="Discard failed upload"
                            onClick={() =>
                              setUploads((prev) =>
                                prev.filter((u) => u.id !== task.id)
                              )
                            }
                            className="size-[30px] rounded-[6px] bg-crit text-white flex items-center justify-center cursor-pointer"
                          >
                            <X className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Notice */}
          <div
            role="note"
            className="flex gap-2.5 rounded-[12px] bg-info-tint px-3.5 py-3 text-[14px] text-info"
          >
            <Info className="size-5 shrink-0 mt-0.5" strokeWidth={1.75} />
            <span>
              Select photos, then press <strong>Make item</strong>. Photos taken
              within 20 seconds of each other are grouped for you.
            </span>
          </div>

          {/* Unsorted Tray */}
          <section aria-labelledby="unsorted-heading" className="space-y-3">
            <div className="flex items-baseline gap-2">
              <h2
                id="unsorted-heading"
                className="font-display text-[20px] font-medium text-ink"
              >
                Unsorted
              </h2>
              <span className="ml-auto text-[14px] text-ink-3 tabular-nums">
                {stagedPhotos.length > 0
                  ? `${stagedPhotos.length} photos`
                  : 'All sorted'}
              </span>
            </div>
            {stagedPhotos.length > 0 && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(
                      selectedIds.size === stagedPhotos.length
                        ? new Set()
                        : new Set(stagedPhotos.map((p) => p.id))
                    )
                  }
                  className="min-h-[40px] px-3 rounded-[8px] border border-line-strong bg-surface text-[14px] font-medium text-ink hover:bg-sunken cursor-pointer"
                >
                  {selectedIds.size === stagedPhotos.length ? 'Unselect all' : 'Select all'}
                </button>
                <button
                  type="button"
                  disabled={busyAction === 'delete-photos'}
                  onClick={() => void deleteStagedPhotos(stagedPhotos.map((p) => p.id))}
                  className="min-h-[40px] px-3 rounded-[8px] border border-line-strong bg-surface text-[14px] font-medium text-red-700 hover:bg-sunken cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Trash2 className="size-4" />
                  Delete all {stagedPhotos.length}
                </button>
              </div>
            )}

            {stagedPhotos.length === 0 ? (
              <div className="rounded-[16px] border border-line bg-surface p-6 text-center text-[14px] text-ink-3">
                No unsorted photos yet. Take photos or drop files above to start
                staging.
              </div>
            ) : (
              <div className="space-y-4">
                {timeClusters.map((cluster, clusterIdx) => {
                  const clusterIds = cluster.map((p) => p.id);
                  const allSelected = clusterIds.every((id) =>
                    selectedIds.has(id)
                  );
                  const timeLabel = formatClusterTime(cluster[0].captured_at);

                  return (
                    <div
                      key={cluster[0].id}
                      className="rounded-[16px] bg-surface p-3 border border-line shadow-e1 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-semibold uppercase tracking-[0.05em] text-ink-3">
                          Burst {clusterIdx + 1} · {cluster.length}{' '}
                          {cluster.length === 1 ? 'photo' : 'photos'}
                          {timeLabel ? ` · ${timeLabel}` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleClusterSelection(clusterIds)}
                          className="min-h-[32px] px-2.5 rounded-[6px] text-[13px] font-medium text-forest hover:bg-forest-tint cursor-pointer"
                        >
                          {allSelected ? 'Deselect group' : 'Select group'}
                        </button>
                      </div>

                      <div
                        role="listbox"
                        aria-multiselectable="true"
                        aria-label={`Suggested photo group ${clusterIdx + 1}`}
                        className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-8 gap-1.5"
                      >
                        {cluster.map((photo, idx) => {
                          const isSelected = selectedIds.has(photo.id);
                          return (
                            <div
                              key={photo.id}
                              role="option"
                              tabIndex={0}
                              draggable
                              aria-selected={isSelected}
                              aria-label={`Unsorted photo ${idx + 1}${
                                isSelected ? ', selected' : ''
                              }`}
                              onClick={() => toggleSelect(photo.id)}
                              onKeyDown={(e) => {
                                if (e.key === ' ' || e.key === 'Enter') {
                                  e.preventDefault();
                                  toggleSelect(photo.id);
                                }
                              }}
                              onDragStart={(e) => {
                                setDragPayload({
                                  source: 'unsorted',
                                  photoId: photo.id,
                                });
                                e.dataTransfer.effectAllowed = 'move';
                              }}
                              onDragEnd={() => {
                                setDragPayload(null);
                                setDragOverItemId(null);
                              }}
                              className={cn(
                                'group relative aspect-square rounded-[8px] overflow-hidden bg-sunken cursor-grab select-none',
                                isSelected
                                  ? 'ring-[3px] ring-forest ring-inset'
                                  : 'border border-line'
                              )}
                            >
                              {photo.thumb_url ?? photo.signed_url ? (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={photo.thumb_url ?? photo.signed_url}
                                  alt={photo.original_filename || 'Staged photo'}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="h-full w-full flex items-center justify-center text-[11px] text-ink-3">
                                  Photo
                                </div>
                              )}

                              <span
                                aria-hidden="true"
                                className={cn(
                                  'absolute right-1.5 top-1.5 size-[22px] rounded-full flex items-center justify-center transition-colors',
                                  isSelected
                                    ? 'bg-forest text-white'
                                    : 'bg-surface/90 border border-line-strong text-transparent'
                                )}
                              >
                                <Check className="size-3.5" strokeWidth={2.5} />
                              </span>

                              <button
                                type="button"
                                aria-label="Delete staged photo"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void deleteStagedPhoto(photo.id);
                                }}
                                className="absolute left-1.5 bottom-1.5 size-8 rounded-[6px] bg-ink/75 text-white flex items-center justify-center opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Grouped Items */}
          <section aria-labelledby="items-heading" className="space-y-3">
            <div className="flex items-baseline gap-2">
              <h2
                id="items-heading"
                className="font-display text-[20px] font-medium text-ink"
              >
                Items
              </h2>
              <span className="ml-auto text-[14px] text-ink-3 tabular-nums">
                {stagedItems.length}{' '}
                {stagedItems.length === 1 ? 'item' : 'items'} ·{' '}
                {totalGroupedPhotos} photos
              </span>
            </div>

            {stagedItems.length === 0 ? (
              <div className="rounded-[16px] border border-line bg-surface p-6 text-center text-[14px] text-ink-3">
                Select photos above and press <strong>Make item</strong> to
                create your first item group.
              </div>
            ) : (
              <div className="space-y-3">
                {stagedItems.map((item) => {
                  const photos = item.photos ?? [];
                  const capMessage = groupMessages[item.id];
                  return (
                    <article
                      key={item.id}
                      onDragOver={(e) => {
                        if (dragPayload?.source === 'unsorted') {
                          e.preventDefault();
                          setDragOverItemId(item.id);
                        }
                      }}
                      onDragLeave={() => {
                        if (dragOverItemId === item.id) setDragOverItemId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragOverItemId(null);
                        if (dragPayload?.source === 'unsorted') {
                          const targetPhoto = stagedPhotos.find(
                            (p) => p.id === dragPayload.photoId
                          );
                          if (targetPhoto) {
                            void addStagedPhotosToItem(item.id, [targetPhoto]);
                          }
                          setDragPayload(null);
                        }
                      }}
                      className={cn(
                        'rounded-[20px] bg-surface p-3.5 shadow-e1 border transition-shadow space-y-3',
                        dragOverItemId === item.id
                          ? 'border-forest ring-2 ring-forest shadow-e2'
                          : 'border-line'
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <HangTag code={item.item_number} />
                        <label className="sr-only" htmlFor={`title-${item.id}`}>
                          Working name for {item.item_number}
                        </label>
                        <input
                          id={`title-${item.id}`}
                          type="text"
                          key={`${item.id}-${item.title}`}
                          defaultValue={item.title}
                          placeholder="Working name (optional)…"
                          onBlur={(e) => {
                            if (e.target.value !== item.title) {
                              void saveGroupTitle(item.id, e.target.value);
                            }
                          }}
                          className="flex-1 min-w-0 min-h-[38px] rounded-[6px] px-2 text-[16px] font-semibold text-ink bg-transparent hover:bg-paper focus:bg-paper focus:outline-2 focus:outline-forest"
                        />
                        <Link
                          href={`/item/${item.id}`}
                          title={`Open ${item.item_number}`}
                          aria-label={`Open ${item.item_number}`}
                          className="size-10 rounded-[8px] flex items-center justify-center text-ink-2 hover:bg-sunken"
                        >
                          <ExternalLink className="size-4" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => void handleSplitGroup(item.id)}
                          aria-label={`Split ${item.item_number} back to unsorted`}
                          title="Split back to unsorted"
                          className="size-10 rounded-[8px] flex items-center justify-center text-ink-2 hover:bg-sunken cursor-pointer"
                        >
                          <Split className="size-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveStagedItem(item.id)}
                          aria-label={`Remove ${item.item_number}`}
                          title="Remove item"
                          className="size-10 rounded-[8px] flex items-center justify-center text-red-700 hover:bg-sunken cursor-pointer"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>

                      {(() => {
                        const job = getLatestJobForItem(item.id);
                        const hasResult = Boolean(item.analysis_estimated_price || job?.result);
                        if (!job && !hasResult) return null;

                        if (job && (job.status === 'queued' || job.status === 'running')) {
                          return (
                            <div className="flex items-center gap-2 rounded-[10px] bg-sunken px-3 py-2 text-[13px] text-ink">
                              <Loader2 className="size-3.5 animate-spin text-forest" />
                              <span>
                                {job.status === 'queued'
                                  ? 'Queued for research…'
                                  : `Analyzing (${job.mode === 'detailed' ? 'detailed' : 'fast'})…`}
                              </span>
                            </div>
                          );
                        }

                        if (job?.status === 'failed') {
                          return (
                            <div
                              role="alert"
                              className="flex items-center justify-between gap-2 rounded-[10px] bg-crit-tint px-3 py-2 text-[13px] text-crit"
                            >
                              <span className="truncate">
                                {job.error || 'Research failed'}
                              </span>
                              <button
                                type="button"
                                onClick={() => void startResearch([item.id], depth)}
                                className="shrink-0 font-semibold underline cursor-pointer"
                              >
                                Retry
                              </button>
                            </div>
                          );
                        }

                        const jobResult = isResearchResult(job?.result) ? job.result : null;
                        const price =
                          jobResult?.estimatedPrice ?? item.analysis_estimated_price;
                        const underFloor =
                          jobResult?.under_floor ?? isUnderFloor(price);

                        return (
                          <div className="flex flex-wrap items-center gap-2 rounded-[10px] bg-sunken px-3 py-2 text-[13px]">
                            {price && (
                              <span className="font-semibold text-ink tabular-nums">
                                {price}
                              </span>
                            )}
                            {item.assigned_aesthetic && (
                              <span className="text-ink-2">· {item.assigned_aesthetic}</span>
                            )}
                            {underFloor && (
                              <span className="rounded-[4px] bg-crit-tint text-crit px-2 py-0.5 text-[11px] font-semibold">
                                Under $15 — pass
                              </span>
                            )}
                            <Link
                              href={`/item/${item.id}`}
                              className="ml-auto text-[12px] font-semibold text-forest hover:underline"
                            >
                              View details
                            </Link>
                          </div>
                        );
                      })()}

                      {capMessage && (
                        <div
                          role="status"
                          className="rounded-[8px] bg-warn-tint px-3 py-2 text-[13px] font-medium text-warn"
                        >
                          {capMessage}
                        </div>
                      )}

                      <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-6 gap-2">
                        {photos.map((photo, idx) => (
                          <div
                            key={photo.id}
                            draggable
                            onDragStart={(e) => {
                              setDragPayload({
                                source: 'group',
                                itemId: item.id,
                                photoId: photo.id,
                                index: idx,
                              });
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                            onDragEnd={() => setDragPayload(null)}
                            onDragOver={(e) => {
                              if (
                                dragPayload?.source === 'group' &&
                                dragPayload.itemId === item.id
                              ) {
                                e.preventDefault();
                              }
                            }}
                            onDrop={(e) => {
                              if (
                                dragPayload?.source === 'group' &&
                                dragPayload.itemId === item.id
                              ) {
                                e.preventDefault();
                                e.stopPropagation();
                                void handleReorderInGroup(
                                  item.id,
                                  dragPayload.index,
                                  idx
                                );
                                setDragPayload(null);
                              }
                            }}
                            onDoubleClick={() =>
                              void handleMakeCover(item.id, photo.id)
                            }
                            className="relative aspect-square rounded-[8px] overflow-hidden bg-sunken border border-line cursor-grab"
                          >
                            {photo.thumb_url ?? photo.signed_url ? (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img
                                src={photo.thumb_url ?? photo.signed_url}
                                alt={`${item.item_number} photo ${idx + 1}`}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="h-full w-full flex items-center justify-center text-[11px] text-ink-3">
                                Photo
                              </div>
                            )}

                            {photo.is_cover && (
                              <span className="absolute left-1 top-1 inline-flex items-center gap-0.5 rounded-[4px] bg-brass-tint px-1.5 py-0.5 text-[10px] font-semibold text-brass-ink">
                                <Star className="size-2.5 fill-current" />
                                Cover
                              </span>
                            )}

                            <button
                              type="button"
                              aria-label={`Remove photo ${idx + 1} from ${item.item_number}`}
                              onClick={() =>
                                void handleRemoveFromGroup(item.id, photo.id)
                              }
                              className="absolute right-1 top-1 size-6 rounded-[5px] bg-ink/75 text-white flex items-center justify-center hover:bg-crit cursor-pointer"
                            >
                              <X className="size-3.5" />
                            </button>

                            <div className="absolute inset-x-1 bottom-1 flex items-center justify-between gap-0.5">
                              <div className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  aria-label={`Move photo ${idx + 1} left`}
                                  onClick={() => void handleMoveLeft(item.id, idx)}
                                  className="size-6 rounded-[5px] bg-surface/90 text-ink flex items-center justify-center disabled:opacity-40 cursor-pointer"
                                >
                                  <ChevronLeft className="size-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === photos.length - 1}
                                  aria-label={`Move photo ${idx + 1} right`}
                                  onClick={() => void handleMoveRight(item.id, idx)}
                                  className="size-6 rounded-[5px] bg-surface/90 text-ink flex items-center justify-center disabled:opacity-40 cursor-pointer"
                                >
                                  <ChevronRight className="size-3.5" />
                                </button>
                              </div>

                              {!photo.is_cover && (
                                <button
                                  type="button"
                                  aria-label={`Make photo ${idx + 1} cover`}
                                  title="Make cover"
                                  onClick={() =>
                                    void handleMakeCover(item.id, photo.id)
                                  }
                                  className="h-6 px-1.5 rounded-[5px] bg-ink/80 text-white text-[10px] font-semibold cursor-pointer"
                                >
                                  Make cover
                                </button>
                              )}
                            </div>
                          </div>
                        ))}

                        <button
                          type="button"
                          onClick={() => handleGroupAddSlotClick(item.id)}
                          aria-label={`Add photos to ${item.item_number}`}
                          title={
                            selectedIds.size > 0
                              ? `Add ${selectedIds.size} selected photo(s)`
                              : 'Add photos'
                          }
                          className="aspect-square rounded-[8px] border border-dashed border-line-strong bg-paper hover:bg-sunken flex flex-col items-center justify-center gap-1 text-ink-3 cursor-pointer"
                        >
                          <Plus className="size-5" />
                          <span className="text-[11px] font-medium">
                            {photos.length}/{MAX_PHOTOS_PER_ITEM}
                          </span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5 text-[12px] text-ink-3">
                        <GripVertical className="size-3.5 shrink-0" />
                        <span>
                          Drag or use arrows to reorder · double-click or tap Make
                          cover
                        </span>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Analyze Panel (Fast and Detailed ONLY) */}
        <aside
          aria-label="Analyze"
          className="lg:sticky lg:top-20 rounded-[20px] bg-surface p-5 shadow-e1 border border-line space-y-4"
        >
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-[20px] font-medium text-ink">
              Analyze <span className="tabular-nums">{stagedItems.length}</span>{' '}
              {stagedItems.length === 1 ? 'item' : 'items'}
            </h2>
            {researchRunning && (
              <span className="text-[12px] font-medium text-forest inline-flex items-center gap-1">
                <Loader2 className="size-3 animate-spin" />
                Running
              </span>
            )}
          </div>

          <div
            role="radiogroup"
            aria-label="Appraisal depth"
            className="grid grid-cols-2 gap-1 p-1 rounded-[10px] bg-sunken"
          >
            <button
              type="button"
              role="radio"
              aria-checked={depth === 'fast'}
              onClick={() => setDepth('fast')}
              className={cn(
                'min-h-[48px] rounded-[7px] px-2 py-1.5 text-center transition-colors cursor-pointer',
                depth === 'fast'
                  ? 'bg-surface text-ink shadow-e1'
                  : 'text-ink-2 hover:text-ink'
              )}
            >
              <span className="block text-[14px] font-semibold">Fast</span>
              <span className="block text-[11px] text-ink-3">
                ~20 s · + eBay.ca comps
              </span>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={depth === 'detailed'}
              onClick={() => setDepth('detailed')}
              className={cn(
                'min-h-[48px] rounded-[7px] px-2 py-1.5 text-center transition-colors cursor-pointer',
                depth === 'detailed'
                  ? 'bg-surface text-ink shadow-e1'
                  : 'text-ink-2 hover:text-ink'
              )}
            >
              <span className="block text-[14px] font-semibold">Detailed</span>
              <span className="block text-[11px] text-ink-3">
                ~60 s · + maker, era
              </span>
            </button>
          </div>

          {researchEnqueueError && (
            <div
              role="alert"
              className="rounded-[10px] bg-crit-tint p-2.5 text-[13px] text-crit flex items-start gap-2"
            >
              <AlertTriangle className="size-4 shrink-0 mt-0.5" />
              <span className="flex-1">{researchEnqueueError}</span>
            </div>
          )}

          <button
            type="button"
            disabled={stagedItems.length === 0 || researchRunning}
            onClick={() => {
              const ids = stagedItems
                .filter((i) => (i.photos?.length ?? 0) > 0)
                .map((i) => i.id);
              if (ids.length === 0) {
                showToast('Add at least one photo to an item before analyzing.');
                return;
              }
              if (onAnalyze) {
                void onAnalyze(ids, depth);
              } else {
                void startResearch(ids, depth);
              }
            }}
            className="w-full min-h-[56px] rounded-[12px] bg-forest hover:bg-forest/90 text-white font-semibold text-[16px] px-4 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {researchRunning ? (
              <>
                <Loader2 className="size-5 animate-spin" />
                <span>
                  Analyzing{' '}
                  {
                    Object.values(researchJobsById).filter(
                      (j) => j.status === 'done'
                    ).length
                  }
                  /{Object.keys(researchJobsById).length}…
                </span>
              </>
            ) : (
              <>
                <Sparkles className="size-5" />
                <span>
                  Analyze {stagedItems.length}{' '}
                  {stagedItems.length === 1 ? 'item' : 'items'}
                </span>
              </>
            )}
          </button>

          <p className="text-[13px] leading-[18px] text-ink-3">
            Unsorted photos and item groups stay saved here across refreshes and
            devices.
          </p>
        </aside>
      </div>

      {/* Floating Selection Bar */}
      {selectedIds.size > 0 && (
        <div
          role="toolbar"
          aria-label="Selection actions"
          className="fixed left-3 right-3 bottom-[calc(76px+env(safe-area-inset-bottom))] lg:left-[calc(240px+32px)] lg:right-auto lg:bottom-8 lg:min-w-[460px] z-40 flex items-center gap-2 rounded-[16px] bg-ink text-paper p-2 pl-4 shadow-e3"
        >
          <span className="flex-1 font-semibold text-[15px] tabular-nums">
            {selectedIds.size} selected
          </span>
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="min-h-[44px] px-3 rounded-[8px] text-[14px] font-medium text-paper hover:bg-white/10 cursor-pointer"
          >
            Clear
          </button>
          <button
            type="button"
            disabled={busyAction === 'delete-photos'}
            onClick={() => void deleteStagedPhotos(Array.from(selectedIds))}
            aria-label={`Delete ${selectedIds.size} selected photos`}
            className="min-h-[44px] px-3 rounded-[8px] text-[14px] font-medium text-paper hover:bg-white/10 cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <Trash2 className="size-4" />
            Delete
          </button>
          <button
            type="button"
            disabled={busyAction === 'make-item'}
            onClick={() => void handleMakeItem()}
            className="min-h-[44px] px-4 rounded-[10px] bg-paper text-ink text-[14px] font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Layers className="size-4" />
            {busyAction === 'make-item' ? 'Creating…' : 'Make item'}
          </button>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 -translate-x-1/2 bottom-[88px] lg:bottom-8 z-50 rounded-[10px] bg-ink text-paper px-4 py-2.5 text-[14px] font-medium shadow-e3"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
