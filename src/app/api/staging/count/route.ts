import { NextResponse } from 'next/server';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/server';

export async function GET() {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ count: 0 });
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ count: 0 });
  }

  const { data: ledgerId, error: joinError } = await supabase.rpc('ensure_ledger_membership');
  if (joinError || !ledgerId) {
    return NextResponse.json({ count: 0 });
  }

  const { count, error } = await supabase
    .from('staged_photos')
    .select('id', { count: 'exact', head: true })
    .eq('ledger_id', ledgerId)
    .is('deleted_at', null);

  if (error) {
    return NextResponse.json({ count: 0 });
  }

  return NextResponse.json({ count: count ?? 0 });
}
