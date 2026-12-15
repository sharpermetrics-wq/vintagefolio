#!/usr/bin/env node
/**
 * Generates warm studio-style vintage product illustrations as PNGs under public/demo/
 * using sharp (SVG -> PNG). Zero external network calls, no copyrighted logos or photos.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const OUT_DIR = path.resolve(process.cwd(), 'public', 'demo');

const BACKDROPS = {
  linen: { top: '#F4EFE4', bottom: '#E5DCCB', surface: '#DDD2BE', accent: '#C6B79E' },
  plaster: { top: '#F5F0E6', bottom: '#E9E0D1', surface: '#DFD4C2', accent: '#CFC1AA' },
  sage: { top: '#EEF1EA', bottom: '#DDE4D7', surface: '#CFD8C7', accent: '#B8C4AE' },
  terracotta: { top: '#F5EAE2', bottom: '#E8D5C7', surface: '#DEC6B5', accent: '#CCA993' },
  slate: { top: '#ECEFF1', bottom: '#DCE2E6', surface: '#CDD5DB', accent: '#B6C1C9' },
  cream: { top: '#FBF8F1', bottom: '#EFE8D8', surface: '#E4DAC5', accent: '#D4C7AE' },
  white: { top: '#FAF9F6', bottom: '#F2F0EB', surface: '#E9E6DF', accent: '#DBD7CE' },
};

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function wrapStudioSvg({ backdrop = 'linen', tag = '', era = '', art, angle = 'front' }) {
  const b = BACKDROPS[backdrop] || BACKDROPS.linen;
  const grain = angle === 'detail' ? 0.08 : 0.04;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900" viewBox="0 0 900 900">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.2" y2="1">
      <stop offset="0%" stop-color="${b.top}"/>
      <stop offset="68%" stop-color="${b.bottom}"/>
      <stop offset="100%" stop-color="${b.surface}"/>
    </linearGradient>
    <radialGradient id="spot" cx="50%" cy="38%" r="55%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.48"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="shadow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#1B1915" stop-opacity="0.24"/>
      <stop offset="70%" stop-color="#1B1915" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#1B1915" stop-opacity="0"/>
    </radialGradient>
    <pattern id="weave" width="12" height="12" patternUnits="userSpaceOnUse">
      <path d="M0 6 H12 M6 0 V12" stroke="#1B1915" stroke-opacity="${grain}" stroke-width="0.6"/>
    </pattern>
  </defs>

  <rect width="900" height="900" fill="url(#bg)"/>
  <rect width="900" height="900" fill="url(#weave)"/>
  <rect width="900" height="900" fill="url(#spot)"/>

  <!-- Studio table horizon -->
  <rect x="0" y="655" width="900" height="245" fill="${b.surface}" fill-opacity="0.62"/>
  <line x1="0" y1="655" x2="900" y2="655" stroke="${b.accent}" stroke-width="1.5" stroke-opacity="0.6"/>

  <!-- Soft ground shadow -->
  <ellipse cx="450" cy="686" rx="255" ry="34" fill="url(#shadow)"/>

  <!-- Subtle corner registration -->
  <rect x="34" y="34" width="832" height="832" rx="18" fill="none" stroke="#1B1915" stroke-opacity="0.06" stroke-width="1.2"/>

  <!-- Product illustration -->
  <g>${art}</g>

  <!-- Subtle archival catalog footer -->
  <g opacity="0.62">
    <text x="58" y="838" font-family="Georgia, serif" font-size="18" letter-spacing="2.2" fill="#4A443B">${esc(tag.toUpperCase())}</text>
    <text x="842" y="838" text-anchor="end" font-family="monospace" font-size="15" letter-spacing="1.4" fill="#665E52">${esc(era.toUpperCase())}</text>
  </g>
</svg>`;
}

const ITEMS = [
  {
    slug: 'teak-sideboard',
    backdrop: 'linen',
    tag: 'Danish Teak Credenza',
    era: 'c. 1964 · Denmark',
    art: `
      <polygon points="196,540 218,540 202,682 186,682" fill="#7D4927"/>
      <polygon points="682,540 704,540 714,682 698,682" fill="#7D4927"/>
      <polygon points="248,540 264,540 256,668 242,668" fill="#63381C"/>
      <polygon points="636,540 652,540 658,668 644,668" fill="#63381C"/>
      <rect x="184" y="534" width="532" height="16" rx="3" fill="#6B3C1E"/>
      <rect x="148" y="352" width="604" height="186" rx="8" fill="#A66033" stroke="#6E3C1D" stroke-width="3"/>
      <rect x="160" y="364" width="580" height="162" rx="4" fill="#B66E3E"/>
      <line x1="164" y1="395" x2="736" y2="395" stroke="#8C4E27" stroke-opacity="0.28" stroke-width="2"/>
      <line x1="164" y1="448" x2="736" y2="448" stroke="#8C4E27" stroke-opacity="0.22" stroke-width="2"/>
      <line x1="164" y1="495" x2="736" y2="495" stroke="#8C4E27" stroke-opacity="0.26" stroke-width="2"/>
      <line x1="352" y1="364" x2="352" y2="526" stroke="#6E3C1D" stroke-width="3"/>
      <line x1="548" y1="364" x2="548" y2="526" stroke="#6E3C1D" stroke-width="3"/>
      <line x1="352" y1="418" x2="548" y2="418" stroke="#6E3C1D" stroke-width="2.5"/>
      <line x1="352" y1="472" x2="548" y2="472" stroke="#6E3C1D" stroke-width="2.5"/>
      <rect x="314" y="424" width="16" height="44" rx="8" fill="#5A2F15"/>
      <rect x="570" y="424" width="16" height="44" rx="8" fill="#5A2F15"/>
      <rect x="424" y="385" width="52" height="10" rx="5" fill="#5A2F15"/>
      <rect x="424" y="439" width="52" height="10" rx="5" fill="#5A2F15"/>
      <rect x="424" y="493" width="52" height="10" rx="5" fill="#5A2F15"/>
      <ellipse cx="268" cy="350" rx="34" ry="8" fill="#5A2F15" fill-opacity="0.25"/>
      <path d="M244 350 C236 312 248 274 260 258 L260 232 L276 232 L276 258 C288 274 300 312 292 350 Z" fill="#1F3B2C"/>
      <path d="M268 232 C276 196 296 172 318 164" fill="none" stroke="#4D6B53" stroke-width="3.5" stroke-linecap="round"/>
      <ellipse cx="302" cy="184" rx="14" ry="6" transform="rotate(-24 302 184)" fill="#628067"/>
      <ellipse cx="288" cy="204" rx="12" ry="5" transform="rotate(28 288 204)" fill="#4D6B53"/>
    `,
    detailArt: `
      <rect x="190" y="210" width="520" height="420" rx="18" fill="#A86336" stroke="#6E3C1D" stroke-width="4"/>
      <line x1="210" y1="280" x2="690" y2="280" stroke="#7A4320" stroke-opacity="0.35" stroke-width="2"/>
      <line x1="210" y1="360" x2="690" y2="360" stroke="#7A4320" stroke-opacity="0.35" stroke-width="2"/>
      <line x1="210" y1="450" x2="690" y2="450" stroke="#7A4320" stroke-opacity="0.35" stroke-width="2"/>
      <line x1="210" y1="540" x2="690" y2="540" stroke="#7A4320" stroke-opacity="0.35" stroke-width="2"/>
      <ellipse cx="450" cy="420" rx="165" ry="96" fill="#8C4E27" fill-opacity="0.55" stroke="#45220D" stroke-width="4"/>
      <ellipse cx="450" cy="420" rx="146" ry="78" fill="none" stroke="#45220D" stroke-width="2" stroke-dasharray="6 4"/>
      <text x="450" y="405" text-anchor="middle" font-family="Georgia, serif" font-size="28" letter-spacing="4" fill="#321707">MADE IN DENMARK</text>
      <text x="450" y="445" text-anchor="middle" font-family="monospace" font-size="20" letter-spacing="3" fill="#321707">DANISH FURNITURE</text>
      <text x="450" y="476" text-anchor="middle" font-family="monospace" font-size="16" letter-spacing="2" fill="#45220D">TEAK · NO. 42</text>
    `,
  },
  {
    slug: 'pyrex-butterfly-gold',
    backdrop: 'cream',
    tag: 'Opal Glass Nesting Bowls',
    era: '1972 · Set of 4',
    art: `
      <path d="M210 530 C215 628 295 668 450 668 C605 668 685 628 690 530 Z" fill="#C98A2B" stroke="#9B671B" stroke-width="3"/>
      <ellipse cx="450" cy="530" rx="240" ry="26" fill="#E3B155" stroke="#9B671B" stroke-width="2.5"/>
      <path d="M192 528 Q210 518 220 536 L216 558 Q195 552 192 528 Z" fill="#C98A2B" stroke="#9B671B" stroke-width="2.5"/>
      <path d="M708 528 Q690 518 680 536 L684 558 Q705 552 708 528 Z" fill="#C98A2B" stroke="#9B671B" stroke-width="2.5"/>
      <g fill="#FFFDF8" opacity="0.88">
        <circle cx="330" cy="595" r="9"/><circle cx="318" cy="588" r="5"/><circle cx="342" cy="588" r="5"/><circle cx="330" cy="579" r="5"/>
        <circle cx="450" cy="605" r="10"/><circle cx="436" cy="596" r="6"/><circle cx="464" cy="596" r="6"/><circle cx="450" cy="588" r="6"/>
        <circle cx="570" cy="595" r="9"/><circle cx="558" cy="588" r="5"/><circle cx="582" cy="588" r="5"/><circle cx="570" cy="579" r="5"/>
      </g>
      <path d="M268 426 C272 505 335 538 450 538 C565 538 628 505 632 426 Z" fill="#FAF6ED" stroke="#C9B99B" stroke-width="3"/>
      <ellipse cx="450" cy="426" rx="182" ry="22" fill="#FFFFFF" stroke="#C9B99B" stroke-width="2.5"/>
      <g fill="#C98A2B" opacity="0.9">
        <circle cx="365" cy="482" r="7"/><circle cx="354" cy="476" r="4"/><circle cx="376" cy="476" r="4"/>
        <circle cx="450" cy="488" r="8"/><circle cx="438" cy="480" r="5"/><circle cx="462" cy="480" r="5"/>
        <circle cx="535" cy="482" r="7"/><circle cx="524" cy="476" r="4"/><circle cx="546" cy="476" r="4"/>
      </g>
      <path d="M322 336 C326 400 374 426 450 426 C526 426 574 400 578 336 Z" fill="#D59B38" stroke="#9B671B" stroke-width="3"/>
      <ellipse cx="450" cy="336" rx="128" ry="17" fill="#EBC26B" stroke="#9B671B" stroke-width="2.5"/>
      <g fill="#FFFDF8" opacity="0.88">
        <circle cx="400" cy="382" r="6"/><circle cx="450" cy="388" r="7"/><circle cx="500" cy="382" r="6"/>
      </g>
    `,
    detailArt: `
      <circle cx="450" cy="435" r="210" fill="#FAF6ED" stroke="#C9B99B" stroke-width="5"/>
      <circle cx="450" cy="435" r="145" fill="none" stroke="#D9CCB4" stroke-width="2.5"/>
      <text x="450" y="410" text-anchor="middle" font-family="Georgia, serif" font-size="30" letter-spacing="5" fill="#7A6D5B">441 · 442 · 443 · 444</text>
      <text x="450" y="452" text-anchor="middle" font-family="monospace" font-size="18" letter-spacing="3" fill="#8E7F6B">OVENWARE · U.S.A.</text>
      <text x="450" y="486" text-anchor="middle" font-family="monospace" font-size="15" letter-spacing="2" fill="#A0927D">1½ PT TO 4 QT SET</text>
    `,
  },
  {
    slug: 'silk-scarf',
    backdrop: 'plaster',
    tag: 'French Silk Twill Carré',
    era: '1980s · 90×90 cm',
    art: `
      <g transform="translate(450 445) rotate(-6)">
        <rect x="-210" y="-210" width="420" height="420" rx="10" fill="#1F3B2C" stroke="#14291E" stroke-width="4"/>
        <rect x="-188" y="-188" width="376" height="376" rx="4" fill="#F5EFE1" stroke="#B58A3F" stroke-width="6"/>
        <rect x="-162" y="-162" width="324" height="324" fill="none" stroke="#9A3A1E" stroke-width="2.5" stroke-dasharray="10 6"/>
        <circle cx="0" cy="0" r="118" fill="#E8DCC6" stroke="#B58A3F" stroke-width="4"/>
        <circle cx="0" cy="0" r="88" fill="#1F3B2C" stroke="#B58A3F" stroke-width="2.5"/>
        <polygon points="0,-78 18,-18 78,0 18,18 0,78 -18,18 -78,0 -18,-18" fill="#B58A3F"/>
        <circle cx="0" cy="0" r="24" fill="#9A3A1E" stroke="#F5EFE1" stroke-width="3"/>
        <circle cx="-132" cy="-132" r="20" fill="#9A3A1E" stroke="#B58A3F" stroke-width="3"/>
        <circle cx="132" cy="-132" r="20" fill="#9A3A1E" stroke="#B58A3F" stroke-width="3"/>
        <circle cx="-132" cy="132" r="20" fill="#9A3A1E" stroke="#B58A3F" stroke-width="3"/>
        <circle cx="132" cy="132" r="20" fill="#9A3A1E" stroke="#B58A3F" stroke-width="3"/>
        <polygon points="-210,-210 210,-210 -210,210" fill="#FFFFFF" fill-opacity="0.06"/>
      </g>
    `,
  },
  {
    slug: 'fiestaware-pitcher',
    backdrop: 'linen',
    tag: 'Art Deco Disk Pitcher',
    era: '1950s · Cobalt & Ivory',
    art: `
      <ellipse cx="565" cy="595" rx="135" ry="26" fill="#C94A29" stroke="#963319" stroke-width="3"/>
      <ellipse cx="565" cy="575" rx="124" ry="22" fill="#E39A2D" stroke="#A66D19" stroke-width="3"/>
      <ellipse cx="565" cy="556" rx="112" ry="18" fill="#F2EAD9" stroke="#C6B79E" stroke-width="2.5"/>
      <path d="M510 358 C578 360 598 440 546 516" fill="none" stroke="#1E4A7A" stroke-width="28" stroke-linecap="round"/>
      <path d="M510 358 C568 360 584 440 540 510" fill="none" stroke="#2D629C" stroke-width="10" stroke-linecap="round"/>
      <circle cx="385" cy="482" r="158" fill="#1E4A7A" stroke="#133357" stroke-width="4"/>
      <circle cx="385" cy="482" r="126" fill="none" stroke="#366BA6" stroke-width="3"/>
      <circle cx="385" cy="482" r="96" fill="none" stroke="#366BA6" stroke-width="2.5"/>
      <circle cx="385" cy="482" r="64" fill="none" stroke="#366BA6" stroke-width="2"/>
      <path d="M236 420 L292 332 L462 332 L486 382 L274 440 Z" fill="#1E4A7A" stroke="#133357" stroke-width="3"/>
      <ellipse cx="382" cy="332" rx="84" ry="14" fill="#2D629C" stroke="#133357" stroke-width="2.5"/>
      <rect x="304" y="628" width="162" height="22" rx="6" fill="#15375C"/>
      <path d="M286 432 A112 112 0 0 1 356 368" fill="none" stroke="#FFFFFF" stroke-opacity="0.32" stroke-width="10" stroke-linecap="round"/>
    `,
  },
  {
    slug: 'seiko-dress-watch',
    backdrop: 'slate',
    tag: 'Automatic Dress Watch',
    era: '1974 · Gold-Plated 36mm',
    art: `
      <rect x="386" y="130" width="128" height="200" rx="14" fill="#4A2D1A" stroke="#2E1A0E" stroke-width="3"/>
      <rect x="386" y="545" width="128" height="205" rx="14" fill="#4A2D1A" stroke="#2E1A0E" stroke-width="3"/>
      <line x1="402" y1="150" x2="402" y2="310" stroke="#A67E53" stroke-width="2" stroke-dasharray="6 6"/>
      <line x1="498" y1="150" x2="498" y2="310" stroke="#A67E53" stroke-width="2" stroke-dasharray="6 6"/>
      <line x1="402" y1="565" x2="402" y2="730" stroke="#A67E53" stroke-width="2" stroke-dasharray="6 6"/>
      <line x1="498" y1="565" x2="498" y2="730" stroke="#A67E53" stroke-width="2" stroke-dasharray="6 6"/>
      <rect x="372" y="294" width="24" height="58" rx="6" fill="#C99A42" stroke="#8C6622" stroke-width="2.5"/>
      <rect x="504" y="294" width="24" height="58" rx="6" fill="#C99A42" stroke="#8C6622" stroke-width="2.5"/>
      <rect x="372" y="528" width="24" height="58" rx="6" fill="#C99A42" stroke="#8C6622" stroke-width="2.5"/>
      <rect x="504" y="528" width="24" height="58" rx="6" fill="#C99A42" stroke="#8C6622" stroke-width="2.5"/>
      <rect x="582" y="422" width="22" height="36" rx="5" fill="#C99A42" stroke="#8C6622" stroke-width="2.5"/>
      <circle cx="450" cy="440" r="142" fill="#D4A64E" stroke="#8C6622" stroke-width="5"/>
      <circle cx="450" cy="440" r="122" fill="#F4ECDC" stroke="#A67C2E" stroke-width="3"/>
      <g stroke="#8C6622" stroke-width="4" stroke-linecap="round">
        <line x1="450" y1="334" x2="450" y2="354"/>
        <line x1="450" y1="526" x2="450" y2="546"/>
        <line x1="344" y1="440" x2="364" y2="440"/>
        <line x1="536" y1="440" x2="556" y2="440"/>
        <line x1="503" y1="348" x2="494" y2="364"/>
        <line x1="542" y1="387" x2="526" y2="396"/>
        <line x1="542" y1="493" x2="526" y2="484"/>
        <line x1="503" y1="532" x2="494" y2="516"/>
        <line x1="397" y1="532" x2="406" y2="516"/>
        <line x1="358" y1="493" x2="374" y2="484"/>
        <line x1="358" y1="387" x2="374" y2="396"/>
        <line x1="397" y1="348" x2="406" y2="364"/>
      </g>
      <rect x="492" y="429" width="38" height="22" rx="2" fill="#FFFDF8" stroke="#A67C2E" stroke-width="1.5"/>
      <text x="511" y="445" text-anchor="middle" font-family="monospace" font-size="12" fill="#1B1915">14</text>
      <text x="450" y="396" text-anchor="middle" font-family="Georgia, serif" font-size="16" letter-spacing="3" fill="#4A443B">AUTOMATIC</text>
      <text x="450" y="496" text-anchor="middle" font-family="monospace" font-size="11" letter-spacing="2" fill="#665E52">21 JEWELS</text>
      <line x1="450" y1="440" x2="392" y2="398" stroke="#1B1915" stroke-width="7" stroke-linecap="round"/>
      <line x1="450" y1="440" x2="522" y2="386" stroke="#1B1915" stroke-width="5" stroke-linecap="round"/>
      <line x1="450" y1="440" x2="450" y2="524" stroke="#B58A3F" stroke-width="2" stroke-linecap="round"/>
      <circle cx="450" cy="440" r="8" fill="#B58A3F"/>
    `,
    detailArt: `
      <circle cx="450" cy="435" r="190" fill="#D5D2CA" stroke="#8A857B" stroke-width="5"/>
      <circle cx="450" cy="435" r="158" fill="#E7E4DD" stroke="#9E988D" stroke-width="2.5"/>
      <text x="450" y="395" text-anchor="middle" font-family="monospace" font-size="22" letter-spacing="3" fill="#4A443B">WATER RESISTANT</text>
      <text x="450" y="438" text-anchor="middle" font-family="Georgia, serif" font-size="28" letter-spacing="4" fill="#1B1915">CAL. 5606-7070</text>
      <text x="450" y="476" text-anchor="middle" font-family="monospace" font-size="18" letter-spacing="3" fill="#665E52">STAINLESS BACK · JAPAN</text>
    `,
  },
  {
    slug: 'mcm-table-lamp',
    backdrop: 'terracotta',
    tag: 'Mid-Century Brass Lamp',
    era: '1960s · Walnut & Linen',
    art: `
      <ellipse cx="450" cy="315" rx="220" ry="150" fill="#F8D894" fill-opacity="0.34"/>
      <polygon points="300,196 600,196 636,396 264,396" fill="#F8F3E6" stroke="#CBBFA8" stroke-width="3"/>
      <line x1="274" y1="365" x2="626" y2="365" stroke="#D5C8B0" stroke-width="2"/>
      <line x1="306" y1="224" x2="594" y2="224" stroke="#D5C8B0" stroke-width="2"/>
      <circle cx="450" cy="182" r="11" fill="#B58A3F"/>
      <rect x="441" y="396" width="18" height="238" fill="#C49A48" stroke="#8C6622" stroke-width="2"/>
      <path d="M412 430 C376 476 372 544 410 598 L490 598 C528 544 524 476 488 430 Z" fill="#7D4927" stroke="#573017" stroke-width="3"/>
      <path d="M430 434 C406 476 404 544 428 594" fill="none" stroke="#A66A3E" stroke-width="5" stroke-opacity="0.5"/>
      <rect x="412" y="418" width="76" height="16" rx="4" fill="#C49A48" stroke="#8C6622" stroke-width="2"/>
      <ellipse cx="450" cy="654" rx="116" ry="22" fill="#B58A3F" stroke="#7A5719" stroke-width="3"/>
      <ellipse cx="450" cy="646" rx="92" ry="14" fill="#D4AA56"/>
    `,
  },
  {
    slug: 'kodak-camera',
    backdrop: 'sage',
    tag: '35mm Rangefinder Camera',
    era: '1958 · Leatherette & Chrome',
    art: `
      <circle cx="204" cy="408" r="16" fill="#C9C5BC" stroke="#6E6A62" stroke-width="3"/>
      <circle cx="696" cy="408" r="16" fill="#C9C5BC" stroke="#6E6A62" stroke-width="3"/>
      <rect x="210" y="330" width="480" height="310" rx="26" fill="#23211E" stroke="#141311" stroke-width="4"/>
      <path d="M210 356 Q210 330 236 330 L664 330 Q690 330 690 356 L690 412 L210 412 Z" fill="#D8D4CB" stroke="#8A857B" stroke-width="3"/>
      <rect x="248" y="294" width="68" height="36" rx="6" fill="#C4C0B6" stroke="#78736A" stroke-width="2.5"/>
      <rect x="388" y="298" width="124" height="32" rx="6" fill="#C4C0B6" stroke="#78736A" stroke-width="2.5"/>
      <rect x="572" y="296" width="54" height="34" rx="8" fill="#B58A3F" stroke="#7A5719" stroke-width="2.5"/>
      <rect x="280" y="352" width="76" height="40" rx="6" fill="#2B3E4C" stroke="#5A5750" stroke-width="3"/>
      <rect x="546" y="358" width="38" height="28" rx="4" fill="#3B4F5E" stroke="#5A5750" stroke-width="2"/>
      <rect x="210" y="612" width="480" height="28" rx="10" fill="#D8D4CB" stroke="#8A857B" stroke-width="2.5"/>
      <circle cx="450" cy="508" r="126" fill="#D8D4CB" stroke="#6E6A62" stroke-width="4"/>
      <circle cx="450" cy="508" r="106" fill="#2E2C28" stroke="#5A5750" stroke-width="3"/>
      <circle cx="450" cy="508" r="82" fill="#B8B3A8" stroke="#6E6A62" stroke-width="2.5"/>
      <circle cx="450" cy="508" r="64" fill="#172026" stroke="#3D4C57" stroke-width="3"/>
      <circle cx="450" cy="508" r="34" fill="#0F171C"/>
      <ellipse cx="426" cy="484" rx="18" ry="10" transform="rotate(-32 426 484)" fill="#7EB2C9" fill-opacity="0.45"/>
      <circle cx="474" cy="528" r="7" fill="#D5A65A" fill-opacity="0.5"/>
    `,
  },
  {
    slug: 'denim-jacket',
    backdrop: 'linen',
    tag: 'Selvedge Denim Trucker',
    era: '1970s · Type III Indigo',
    art: `
      <path d="M276 266 L176 472 L242 504 L318 358 Z" fill="#355273" stroke="#223852" stroke-width="3"/>
      <path d="M624 266 L724 472 L658 504 L582 358 Z" fill="#355273" stroke="#223852" stroke-width="3"/>
      <path d="M276 248 L368 214 L450 250 L532 214 L624 248 L602 628 L298 628 Z" fill="#3D5D82" stroke="#223852" stroke-width="3.5"/>
      <polygon points="368,214 450,250 388,296 344,252" fill="#4B6E96" stroke="#223852" stroke-width="2.5"/>
      <polygon points="532,214 450,250 512,296 556,252" fill="#4B6E96" stroke="#223852" stroke-width="2.5"/>
      <line x1="450" y1="250" x2="450" y2="628" stroke="#223852" stroke-width="3"/>
      <path d="M336 330 L376 628 M564 330 L524 628" stroke="#C99247" stroke-width="2.5" stroke-dasharray="6 4"/>
      <path d="M298 330 L602 330" stroke="#C99247" stroke-width="2.5" stroke-dasharray="6 4"/>
      <rect x="322" y="346" width="88" height="92" rx="4" fill="#355273" stroke="#C99247" stroke-width="2"/>
      <polygon points="322,346 410,346 366,384" fill="#4B6E96" stroke="#223852" stroke-width="2"/>
      <rect x="490" y="346" width="88" height="92" rx="4" fill="#355273" stroke="#C99247" stroke-width="2"/>
      <polygon points="490,346 578,346 534,384" fill="#4B6E96" stroke="#223852" stroke-width="2"/>
      <g fill="#C99A42" stroke="#7A5719" stroke-width="1.5">
        <circle cx="450" cy="310" r="7"/><circle cx="450" cy="382" r="7"/><circle cx="450" cy="454" r="7"/><circle cx="450" cy="526" r="7"/><circle cx="450" cy="596" r="7"/>
        <circle cx="366" cy="370" r="6"/><circle cx="534" cy="370" r="6"/>
      </g>
      <rect x="298" y="592" width="304" height="36" fill="#2F4A69" stroke="#223852" stroke-width="2.5"/>
    `,
  },
  {
    slug: 'pendleton-blanket',
    backdrop: 'cream',
    tag: 'Virgin Wool Cabin Blanket',
    era: '1960s · Heritage Stripe',
    art: `
      <rect x="205" y="458" width="490" height="176" rx="22" fill="#EFE7D6" stroke="#B8AA92" stroke-width="3"/>
      <rect x="208" y="492" width="484" height="22" fill="#1F3B2C"/>
      <rect x="208" y="520" width="484" height="22" fill="#9A3A1E"/>
      <rect x="208" y="548" width="484" height="22" fill="#C99335"/>
      <rect x="208" y="576" width="484" height="22" fill="#284B6E"/>
      <rect x="236" y="294" width="428" height="172" rx="22" fill="#F5EFE2" stroke="#B8AA92" stroke-width="3"/>
      <rect x="239" y="330" width="422" height="20" fill="#1F3B2C"/>
      <rect x="239" y="356" width="422" height="20" fill="#9A3A1E"/>
      <rect x="239" y="382" width="422" height="20" fill="#C99335"/>
      <rect x="239" y="408" width="422" height="20" fill="#284B6E"/>
      <path d="M236 462 L664 462" stroke="#8C3318" stroke-width="4" stroke-dasharray="5 7"/>
      <path d="M205 630 L695 630" stroke="#8C3318" stroke-width="4" stroke-dasharray="5 7"/>
      <rect x="336" y="284" width="28" height="358" rx="6" fill="#6E3C1D" stroke="#45220D" stroke-width="2.5"/>
      <rect x="536" y="284" width="28" height="358" rx="6" fill="#6E3C1D" stroke="#45220D" stroke-width="2.5"/>
      <rect x="330" y="454" width="40" height="24" rx="4" fill="#B58A3F" stroke="#7A5719" stroke-width="2"/>
      <rect x="530" y="454" width="40" height="24" rx="4" fill="#B58A3F" stroke="#7A5719" stroke-width="2"/>
    `,
  },
  {
    slug: 'bankers-lamp',
    backdrop: 'plaster',
    tag: 'Emerald Glass Bankers Lamp',
    era: '1930s · Cast Brass',
    art: `
      <ellipse cx="450" cy="400" rx="220" ry="120" fill="#2E7D54" fill-opacity="0.16"/>
      <rect x="310" y="616" width="280" height="34" rx="8" fill="#B58A3F" stroke="#7A5719" stroke-width="3"/>
      <rect x="342" y="592" width="216" height="26" rx="6" fill="#C99E4E" stroke="#7A5719" stroke-width="2.5"/>
      <path d="M450 592 L450 400 C450 340 450 320 450 310" stroke="#B58A3F" stroke-width="20" stroke-linecap="round"/>
      <path d="M320 348 L580 348" stroke="#B58A3F" stroke-width="10" stroke-linecap="round"/>
      <path d="M292 318 C292 246 362 222 450 222 C538 222 608 246 608 318 L630 390 L270 390 Z" fill="#1F6A45" stroke="#12422A" stroke-width="4"/>
      <path d="M276 388 L624 388" stroke="#FAF6EB" stroke-width="10" stroke-linecap="round"/>
      <path d="M332 276 Q450 246 568 276" fill="none" stroke="#85D1A8" stroke-opacity="0.45" stroke-width="8" stroke-linecap="round"/>
      <line x1="510" y1="392" x2="510" y2="510" stroke="#B58A3F" stroke-width="3" stroke-dasharray="4 4"/>
      <circle cx="510" cy="516" r="9" fill="#B58A3F" stroke="#7A5719" stroke-width="2"/>
    `,
  },
  {
    slug: 'murano-vase',
    backdrop: 'linen',
    tag: 'Sommerso Art Glass Vase',
    era: '1960s · Amber & Ruby',
    art: `
      <path d="M372 194 L528 194 L568 638 Q568 662 540 662 L360 662 Q332 662 332 638 Z" fill="#F2DEC1" fill-opacity="0.65" stroke="#C69D63" stroke-width="3.5"/>
      <path d="M396 226 L504 226 L534 618 Q534 636 512 636 L388 636 Q366 636 366 618 Z" fill="#D98B2B" fill-opacity="0.82"/>
      <path d="M418 270 L482 270 L504 590 Q504 606 484 606 L416 606 Q396 606 396 590 Z" fill="#8C1E2A" fill-opacity="0.88"/>
      <ellipse cx="450" cy="194" rx="78" ry="14" fill="#F7EAD1" stroke="#C69D63" stroke-width="3"/>
      <line x1="364" y1="230" x2="348" y2="626" stroke="#FFFFFF" stroke-opacity="0.55" stroke-width="9" stroke-linecap="round"/>
      <line x1="534" y1="240" x2="548" y2="616" stroke="#FFFFFF" stroke-opacity="0.28" stroke-width="5" stroke-linecap="round"/>
    `,
  },
  {
    slug: 'bone-china-trio',
    backdrop: 'cream',
    tag: 'English Bone China Trio',
    era: '1950s · Gilded Floral',
    art: `
      <circle cx="536" cy="408" r="144" fill="#FFFDF8" stroke="#C9A04A" stroke-width="5"/>
      <circle cx="536" cy="408" r="118" fill="none" stroke="#E8D8B5" stroke-width="2" stroke-dasharray="5 5"/>
      <circle cx="536" cy="408" r="24" fill="#C45E6E" fill-opacity="0.3"/>
      <circle cx="536" cy="408" r="12" fill="#9A3A4A" fill-opacity="0.55"/>
      <ellipse cx="386" cy="616" rx="166" ry="30" fill="#FFFDF8" stroke="#C9A04A" stroke-width="4"/>
      <ellipse cx="386" cy="612" rx="120" ry="18" fill="#F6F0E4"/>
      <path d="M484 484 C544 480 546 558 474 574" fill="none" stroke="#C9A04A" stroke-width="14" stroke-linecap="round"/>
      <path d="M276 468 C280 562 324 606 386 606 C448 606 492 562 496 468 Z" fill="#FFFDF8" stroke="#C9A04A" stroke-width="4"/>
      <ellipse cx="386" cy="468" rx="110" ry="18" fill="#F5EADB" stroke="#C9A04A" stroke-width="3"/>
      <circle cx="356" cy="534" r="16" fill="#C45E6E"/>
      <circle cx="388" cy="542" r="13" fill="#D97B89"/>
      <ellipse cx="332" cy="548" rx="14" ry="6" transform="rotate(-24 332 548)" fill="#4D6B53"/>
      <ellipse cx="412" cy="552" rx="13" ry="6" transform="rotate(20 412 552)" fill="#4D6B53"/>
      <rect x="348" y="600" width="76" height="14" rx="4" fill="#C9A04A"/>
    `,
  },
  {
    slug: 'braun-clock',
    backdrop: 'slate',
    tag: 'German Travel Alarm Clock',
    era: '1980s · Minimalist Quartz',
    art: `
      <rect x="278" y="256" width="344" height="366" rx="22" fill="#232422" stroke="#141513" stroke-width="4"/>
      <rect x="528" y="232" width="44" height="26" rx="5" fill="#2B6741" stroke="#1B4229" stroke-width="2"/>
      <circle cx="450" cy="442" r="128" fill="#181917" stroke="#363835" stroke-width="4"/>
      <g stroke="#F2EFE7" stroke-width="4" stroke-linecap="round">
        <line x1="450" y1="328" x2="450" y2="348"/>
        <line x1="450" y1="536" x2="450" y2="556"/>
        <line x1="336" y1="442" x2="356" y2="442"/>
        <line x1="544" y1="442" x2="564" y2="442"/>
      </g>
      <g stroke="#96948E" stroke-width="2.5">
        <line x1="507" y1="343" x2="498" y2="358"/>
        <line x1="549" y1="385" x2="534" y2="394"/>
        <line x1="549" y1="499" x2="534" y2="490"/>
        <line x1="507" y1="541" x2="498" y2="526"/>
        <line x1="393" y1="541" x2="402" y2="526"/>
        <line x1="351" y1="499" x2="366" y2="490"/>
        <line x1="351" y1="385" x2="366" y2="394"/>
        <line x1="393" y1="343" x2="402" y2="358"/>
      </g>
      <line x1="450" y1="442" x2="394" y2="412" stroke="#F2EFE7" stroke-width="8" stroke-linecap="round"/>
      <line x1="450" y1="442" x2="508" y2="378" stroke="#F2EFE7" stroke-width="6" stroke-linecap="round"/>
      <line x1="450" y1="442" x2="450" y2="534" stroke="#E2B23B" stroke-width="3" stroke-linecap="round"/>
      <circle cx="450" cy="442" r="9" fill="#E2B23B"/>
    `,
  },
  {
    slug: 'dutch-oven',
    backdrop: 'terracotta',
    tag: 'Enameled Cast-Iron Cocotte',
    era: '1970s · Flame Orange',
    art: `
      <path d="M226 426 C172 426 172 486 226 486" fill="none" stroke="#C9451E" stroke-width="22" stroke-linecap="round"/>
      <path d="M674 426 C728 426 728 486 674 486" fill="none" stroke="#C9451E" stroke-width="22" stroke-linecap="round"/>
      <path d="M224 410 L676 410 L656 608 Q650 652 596 652 L304 652 Q250 652 244 608 Z" fill="#D94E22" stroke="#963112" stroke-width="4"/>
      <path d="M236 490 L664 490 L654 596 Q648 634 596 634 L304 634 Q252 634 246 596 Z" fill="#BA3914" fill-opacity="0.5"/>
      <path d="M214 410 C214 334 316 304 450 304 C584 304 686 334 686 410 Z" fill="#E35A2B" stroke="#963112" stroke-width="4"/>
      <ellipse cx="450" cy="364" rx="164" ry="22" fill="none" stroke="#F28557" stroke-width="3"/>
      <ellipse cx="450" cy="342" rx="108" ry="14" fill="none" stroke="#F28557" stroke-width="2.5"/>
      <rect x="424" y="280" width="52" height="28" rx="10" fill="#23211E" stroke="#141311" stroke-width="2.5"/>
      <ellipse cx="450" cy="280" rx="28" ry="9" fill="#3B3833"/>
    `,
  },
  {
    slug: 'brass-candlesticks',
    backdrop: 'sage',
    tag: 'Turned Brass Candlesticks',
    era: '1940s · Matched Pair',
    art: `
      ${[340, 560].map((cx) => `
        <rect x="${cx - 14}" y="176" width="28" height="148" rx="4" fill="#FAF6EB" stroke="#D5C8B0" stroke-width="2"/>
        <ellipse cx="${cx}" cy="326" rx="42" ry="11" fill="#C99A42" stroke="#7A5719" stroke-width="2.5"/>
        <rect x="${cx - 22}" y="326" width="44" height="36" rx="6" fill="#B58A3F" stroke="#7A5719" stroke-width="2.5"/>
        <path d="M${cx - 12} 362 C${cx - 32} 416 ${cx - 10} 458 ${cx - 26} 510 C${cx - 34} 546 ${cx - 14} 576 ${cx - 22} 610 L${cx + 22} 610 C${cx + 14} 576 ${cx + 34} 546 ${cx + 26} 510 C${cx + 10} 458 ${cx + 32} 416 ${cx + 12} 362 Z" fill="#C99A42" stroke="#7A5719" stroke-width="2.5"/>
        <ellipse cx="${cx}" cy="642" rx="76" ry="20" fill="#B58A3F" stroke="#7A5719" stroke-width="3"/>
        <ellipse cx="${cx}" cy="634" rx="56" ry="12" fill="#D9AE5B"/>
      `).join('')}
    `,
  },
  {
    slug: 'vinyl-turntable',
    backdrop: 'plaster',
    tag: 'Walnut Belt-Drive Turntable',
    era: '1976 · Direct Cue',
    art: `
      <rect x="164" y="346" width="572" height="276" rx="14" fill="#8C512B" stroke="#5A3015" stroke-width="4"/>
      <rect x="184" y="366" width="532" height="210" rx="8" fill="#D6D2C9" stroke="#8C877D" stroke-width="2.5"/>
      <circle cx="386" cy="472" r="144" fill="#B8B3A8" stroke="#7A756C" stroke-width="3"/>
      <circle cx="386" cy="472" r="132" fill="#1D1D1B" stroke="#363632" stroke-width="2"/>
      <circle cx="386" cy="472" r="96" fill="none" stroke="#343430" stroke-width="1.5"/>
      <circle cx="386" cy="472" r="68" fill="none" stroke="#343430" stroke-width="1.5"/>
      <circle cx="386" cy="472" r="42" fill="#B58A3F" stroke="#7A5719" stroke-width="2"/>
      <circle cx="386" cy="472" r="7" fill="#D6D2C9"/>
      <circle cx="628" cy="412" r="32" fill="#ABA69B" stroke="#6E6A62" stroke-width="2.5"/>
      <path d="M628 412 L592 500 Q574 536 534 548" fill="none" stroke="#E5E1D8" stroke-width="9" stroke-linecap="round"/>
      <rect x="506" y="538" width="38" height="18" rx="4" transform="rotate(-18 525 547)" fill="#23211E"/>
      <circle cx="634" cy="534" r="16" fill="#23211E" stroke="#8C877D" stroke-width="2"/>
      <rect x="196" y="592" width="120" height="16" rx="4" fill="#5A3015" fill-opacity="0.45"/>
    `,
  },
];

const COVER_VARIANTS = [
  { slug: 'teak-sideboard', preset: 'linen', backdrop: 'linen' },
  { slug: 'teak-sideboard', preset: 'studio', backdrop: 'plaster' },
  { slug: 'teak-sideboard', preset: 'white', backdrop: 'white' },
  { slug: 'pyrex-butterfly-gold', preset: 'linen', backdrop: 'linen' },
  { slug: 'pyrex-butterfly-gold', preset: 'studio', backdrop: 'plaster' },
  { slug: 'pyrex-butterfly-gold', preset: 'white', backdrop: 'white' },
];

const STAGED_PHOTOS = [
  {
    name: 'staged-clock-front.png',
    backdrop: 'linen',
    tag: 'Estate Roll · Shot 01',
    era: 'Unsorted',
    art: ITEMS.find((i) => i.slug === 'braun-clock').art,
  },
  {
    name: 'staged-vase-front.png',
    backdrop: 'plaster',
    tag: 'Estate Roll · Shot 02',
    era: 'Unsorted',
    art: ITEMS.find((i) => i.slug === 'murano-vase').art,
  },
  {
    name: 'staged-lamp-front.png',
    backdrop: 'sage',
    tag: 'Estate Roll · Shot 03',
    era: 'Unsorted',
    art: ITEMS.find((i) => i.slug === 'bankers-lamp').art,
  },
  {
    name: 'staged-china-front.png',
    backdrop: 'cream',
    tag: 'Estate Roll · Shot 04',
    era: 'Unsorted',
    art: ITEMS.find((i) => i.slug === 'bone-china-trio').art,
  },
];

async function renderPng(svg, filename) {
  const outPath = path.join(OUT_DIR, filename);
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(outPath);
  return outPath;
}

async function main() {
  await fs.rm(OUT_DIR, { recursive: true, force: true });
  await fs.mkdir(OUT_DIR, { recursive: true });
  let count = 0;

  for (const item of ITEMS) {
    const svg = wrapStudioSvg(item);
    await renderPng(svg, `${item.slug}-1.png`);
    count += 1;

    if (item.detailArt) {
      const detailSvg = wrapStudioSvg({
        backdrop: item.backdrop,
        tag: `${item.tag} · Maker Mark`,
        era: item.era,
        art: item.detailArt,
        angle: 'detail',
      });
      await renderPng(detailSvg, `${item.slug}-2.png`);
      count += 1;
    }
  }

  for (const v of COVER_VARIANTS) {
    const base = ITEMS.find((i) => i.slug === v.slug);
    const svg = wrapStudioSvg({
      backdrop: v.backdrop || v.preset,
      tag: `${base.tag} · ${v.preset} cover`,
      era: base.era,
      art: base.art,
    });
    await renderPng(svg, `${v.slug}-cover-${v.preset}.png`);
    count += 1;
  }

  for (const s of STAGED_PHOTOS) {
    const svg = wrapStudioSvg(s);
    await renderPng(svg, s.name);
    count += 1;
  }

  console.log(`Generated ${count} studio demo PNGs in ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
