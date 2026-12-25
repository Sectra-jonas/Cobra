// Inline SVG icons shared by the HUD and the menus. No ids inside them: an icon can be on the
// page several times, and a gradient id that first appears in a hidden copy paints nothing.
const svg = (body, box = '0 0 32 32') => `<svg viewBox="${box}" aria-hidden="true" focusable="false">${body}</svg>`;

export const ICONS = {
  cobra: svg(`<path d="M16 2c-7 0-12 5-11 12 1 5 5 7 7 11l1 5h6l1-5c2-4 6-6 7-11 1-7-4-12-11-12z" fill="#3fbf55" stroke="#06240d" stroke-width="1.2"/>
    <path d="M16 2.6C9.6 2.6 5 7.2 5.6 13.5 9 10 12 9 16 9s7 1 10.4 4.5C27 7.2 22.4 2.6 16 2.6z" fill="#8dff97" opacity=".55"/>
    <path d="M16 7c-3 0-5 2-5 5 0 2 2 4 5 5 3-1 5-3 5-5 0-3-2-5-5-5z" fill="#0d3d18" opacity=".55"/>
    <ellipse cx="12.5" cy="11" rx="1.7" ry="2.2" fill="#ffe14d"/><ellipse cx="19.5" cy="11" rx="1.7" ry="2.2" fill="#ffe14d"/>
    <ellipse cx="12.5" cy="11.3" rx=".55" ry="1.6" fill="#111"/><ellipse cx="19.5" cy="11.3" rx=".55" ry="1.6" fill="#111"/>
    <path d="M16 18v4m0 0l-1.5 2m1.5-2l1.5 2" stroke="#ff3b4a" stroke-width="1.3" fill="none" stroke-linecap="round"/>`),
  headbutt: svg('<path d="M7 13c0-3 2-5 5-5h9c3 0 5 2 5 5v6c0 4-3 7-7 7h-5c-4 0-7-3-7-7z" fill="currentColor"/><path d="M12 8v6M16 8v6M20 8v6M7 16h5" stroke="#000" stroke-opacity=".35" stroke-width="1.4"/>'),
  knife: svg('<path d="M4 21L22 9c3-2 6-1 6 1L9 25z" fill="currentColor"/><rect x="2" y="21" width="9" height="4" rx="1.5" transform="rotate(-33 6 23)" fill="currentColor" opacity=".6"/>'),
  pistol: svg('<path d="M3 10h25v5H15l-1 2h-3l-2 9H4l2-9H3z" fill="currentColor"/><rect x="25" y="8" width="2" height="2" fill="currentColor"/>'),
  smg: svg('<path d="M2 11h22l3-2h3v6h-6l-3 3h-4l-1 8h-4l1-8H9l-1 4H5l1-6H2z" fill="currentColor"/><path d="M24 16h7" stroke="#ff4a4a" stroke-width="1.5"/>'),
  pill: svg('<g transform="rotate(-35 16 16)"><rect x="5" y="11" width="22" height="10" rx="5" fill="currentColor" opacity=".55"/><path d="M16 11h6a5 5 0 010 10h-6z" fill="currentColor"/></g>'),
  duck: svg('<path d="M20 6a6 6 0 00-5 9c-5-1-11 1-12 6 0 5 5 8 12 8 8 0 13-3 13-8 0-3-2-5-4-6a6 6 0 00-4-9z" fill="#ffd21f" stroke="#7a5a00" stroke-width="1"/><path d="M8 21c2 3 7 4 11 1" stroke="#b98a00" stroke-width="1.4" fill="none" stroke-linecap="round"/><path d="M25 11l6 1-6 2z" fill="#ff7a1a"/><circle cx="21.5" cy="10" r="1.3" fill="#111"/>'),
  burger: svg('<path d="M4 14C4 7 9 4 16 4s12 3 12 10z" fill="#d98a32"/><g fill="#fff3c8"><ellipse cx="11" cy="8" rx="1" ry=".5"/><ellipse cx="17" cy="7" rx="1" ry=".5"/><ellipse cx="22" cy="10" rx="1" ry=".5"/><ellipse cx="14" cy="11" rx="1" ry=".5"/></g><path d="M3 15c2 2 4-1 6 1s4-1 6 1 4-1 6 1 4-1 8 0v2H3z" fill="#4fbf36"/><rect x="3" y="18" width="26" height="3" fill="#ffb51f"/><rect x="3" y="20" width="26" height="4" rx="2" fill="#5a2d14"/><path d="M4 24h24c0 3-3 4-6 4H10c-3 0-6-1-6-4z" fill="#e3a050"/>'),
  heart: svg('<path d="M16 28C5 20 2 14 4 9c2-5 9-6 12 0 3-6 10-5 12 0 2 5-1 11-12 19z" fill="currentColor"/>'),
  skull: svg('<path d="M16 3C9 3 5 8 5 14c0 4 2 6 4 7v5h3v-3h2v3h4v-3h2v3h3v-5c2-1 4-3 4-7 0-6-4-11-11-11z" fill="currentColor"/><circle cx="11.5" cy="14" r="3" fill="#0a0c14"/><circle cx="20.5" cy="14" r="3" fill="#0a0c14"/><path d="M15 18h2l-1 2z" fill="#0a0c14"/>'),
  grenade: svg('<ellipse cx="15" cy="19" rx="8" ry="9" fill="currentColor"/><path d="M8 17h14M8 21h14M15 10v18" stroke="#000" stroke-opacity=".28" stroke-width="1.2"/><rect x="12" y="6" width="7" height="5" fill="currentColor" opacity=".7"/><path d="M19 8c4 0 6 2 6 5" stroke="currentColor" stroke-width="2" fill="none"/>'),
  // Cold Blood: a frosted drop with a slit pupil
  cold: svg('<path d="M16 2c5 8 9 12 9 18a9 9 0 01-18 0c0-6 4-10 9-18z" fill="currentColor"/><path d="M16 11c2.6 3 2.6 10 0 13-2.6-3-2.6-10 0-13z" fill="#04121c"/><path d="M11 19c0-3 1-5 2-7" stroke="#fff" stroke-opacity=".6" stroke-width="1.3" fill="none" stroke-linecap="round"/>'),
  dash: svg('<path d="M4 7l9 9-9 9h6l9-9-9-9zM16 7l9 9-9 9h5l9-9-9-9z" fill="currentColor"/>'),
  exit: svg('<path d="M4 13h13V6l12 10-12 10v-7H4z" fill="currentColor"/>'),
  lock: svg('<rect x="6" y="14" width="20" height="14" rx="2" fill="currentColor"/><path d="M10 14v-4a6 6 0 0112 0v4" stroke="currentColor" stroke-width="3" fill="none"/><circle cx="16" cy="21" r="2.2" fill="#0a0c14"/>'),
  back: svg('<path d="M20 5L9 16l11 11" stroke="currentColor" stroke-width="4" fill="none" stroke-linecap="square"/>'),
  next: svg('<path d="M12 5l11 11-11 11" stroke="currentColor" stroke-width="4" fill="none" stroke-linecap="square"/>'),
  check: svg('<path d="M5 17l7 7L27 8" stroke="currentColor" stroke-width="4.5" fill="none" stroke-linecap="square"/>'),
  erase: svg('<path d="M11 7h18v18H11L3 16z" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/><path d="M15.5 12l8 8m0-8l-8 8" stroke="currentColor" stroke-width="2.6"/>'),
};

// Level postcards for the level select and the loading screen: flat graphic scenes in each
// level's palette. `slice` lets one drawing fill a wide banner or a narrow card.
const art = (body) => `<svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">${body}</svg>`;
const windows = (x, y, cols, rows, c, seed) => {
  let s = '';
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) if (((i * 7 + j * 13 + seed * 5) % 11) < 4) s += `<path d="M${x + i * 7} ${y + j * 9}h3.5v5h-3.5z" fill="${c}"/>`;
  return s;
};
const LEVEL_ART = {
  city: art(`<path d="M0 0h320v180H0z" fill="#1b1442"/><path d="M0 34h320v106H0z" fill="#3a1a5c"/><path d="M0 70h320v70H0z" fill="#6c1f69"/><path d="M0 104h320v36H0z" fill="#b52d6d"/>
    <circle cx="236" cy="34" r="17" fill="#e6ecff"/><path d="M0 140V92h22V76h26v20h30V70h20v22h40V80h30v24h34V84h26v14h32V74h24v20h36v46z" fill="#43205c"/>
    <path d="M0 140V60h30v26h14v54zM54 140V34h8v-8h20v8h8v106zM104 140V78h34v62zM148 140V48h36v92zM196 140V88h30v52zM240 140V56h34v84zM286 140V72h34v68z" fill="#130d2b"/>
    ${windows(4, 66, 4, 7, '#ffc06a', 1)}${windows(60, 42, 4, 10, '#7fd7ff', 2)}${windows(109, 84, 4, 4, '#ffc06a', 3)}${windows(153, 54, 4, 7, '#ff8cc4', 4)}${windows(201, 94, 3, 3, '#ffc06a', 5)}${windows(245, 62, 4, 4, '#7fd7ff', 6)}${windows(292, 78, 4, 6, '#ffc06a', 7)}
    <path d="M154 116h26v13h-26z" fill="#130d2b" stroke="#ff2f8e" stroke-width="2"/><path d="M159 122.500h5m3 0h9" stroke="#ffd977" stroke-width="2.5"/><path d="M244 104h28v16h-28z" fill="#130d2b" stroke="#2fd2ff" stroke-width="2"/><path d="M249 112h6m3 0h9" stroke="#ff8cc4" stroke-width="2.5"/>
    <path d="M0 140h320v40H0z" fill="#0d0a1e"/><path d="M0 140h320v1.600H0z" fill="#ff5ba6"/><path d="M0 162h70v2H0zM100 162h70v2h-70zM200 162h70v2h-70zM300 162h20v2h-20z" fill="#d9a62f"/>
    <path d="M22 148h48v2H22zM234 147h52v2h-52z" fill="#2fd2ff" opacity=".6"/><path d="M146 150h42v2h-42zM30 170h60v2H30z" fill="#ff2f8e" opacity=".6"/>
    <g stroke="#c8d8ff" stroke-opacity=".3"><path d="M20 0L4 60M70 10L50 84M130 0l-22 78M196 10l-18 66M222 0l-20 70M286 14l-20 72M310 0l-14 50M96 90L84 134M228 70l-14 50"/></g>`),
  rural: art(`<path d="M0 0h320v180H0z" fill="#51294f"/><path d="M0 34h320v100H0z" fill="#a3423f"/><path d="M0 66h320v70H0z" fill="#e87838"/><path d="M0 96h320v44H0z" fill="#ffb14e"/>
    <circle cx="112" cy="104" r="30" fill="#ffe9a8"/><path d="M0 122l40-16 46 12 52-20 60 18 50-14 72 18v30H0z" fill="#8a3f34"/><path d="M0 134l70-8 90 8 80-8 80 8v46H0z" fill="#4a2620"/>
    <path d="M216 134v-30l22-16 22 16v30z" fill="#2a1512"/><path d="M230 134v-16h16v16z" fill="#ffb14e" opacity=".6"/>
    <path d="M182 134l4-44h8l4 44z" fill="none" stroke="#2a1512" stroke-width="3"/><path d="M190 88l16-9m-16 9l-16-9m16 9l-9 16m9-16l9-16m-9 16l-9-16m9 16l9 16" stroke="#2a1512" stroke-width="3"/>
    <path d="M0 150h320v30H0z" fill="#241512"/><path d="M0 164h46v2.5H0zM80 164h46v2.5H80zM160 164h46v2.5h-46zM240 164h46v2.5h-46z" fill="#ffcf70"/>
    <path d="M20 150V96m-10 8h20M66 150v-44m-8 7h16" stroke="#2a1512" stroke-width="3"/><path d="M20 104q24 12 46 9" stroke="#2a1512" fill="none"/>`),
  factory: art(`<path d="M0 0h320v180H0z" fill="#0d0a0c"/><path d="M0 40h320v110H0z" fill="#2a0f0a"/><path d="M0 84h320v66H0z" fill="#6b1d08"/><path d="M0 116h320v34H0z" fill="#c8430c"/>
    <path d="M28 150V34h18v116zM62 150V54h16v96zM262 150V26h20v124z" fill="#140c0c"/><path d="M36 34q-14-16 4-26 18-6 26-2-8 10-18 12-6 6-2 16zM272 26q-12-14 8-22h30q-10 12-24 12-6 4-4 10z" fill="#3b2420"/>
    <path d="M0 150V96l40 14V96l40 14V96l40 14v40zM196 150v-60h54v60z" fill="#1c0f0e"/><path d="M204 100h10v8h-10zM220 100h10v8h-10zM236 100h8v8h-8z" fill="#ff8a2a"/>
    <path d="M142 74h44l-8 34h-28z" fill="#241414" stroke="#ff8a2a" stroke-width="2"/><path d="M164 40v34m-22 0h44" stroke="#140c0c" stroke-width="4"/>
    <path d="M176 104q14 6 12 46h-9q2-32-7-42z" fill="#ffd977"/><path d="M168 150h34l10 30H150z" fill="#ffd977" opacity=".5"/>
    <path d="M0 150h320v30H0z" fill="#0f0909"/><path d="M120 150h120v4H120z" fill="#ffb14e"/>
    <g fill="#ffb14e"><circle cx="150" cy="128" r="1.6"/><circle cx="206" cy="120" r="1.8"/><circle cx="214" cy="100" r="1.2"/><circle cx="132" cy="112" r="1.3"/><circle cx="222" cy="134" r="1.6"/><circle cx="158" cy="116" r="1"/></g>`),
  other: art('<path d="M0 0h320v180H0z" fill="#0b0d18"/><path d="M0 100h320v80H0z" fill="#1a1030"/><path d="M0 100l160-6 160 6M0 120l160-26 160 26M0 146l160-52 160 52M20 180l140-86 140 86M160 94v86" stroke="#ff2f8e" stroke-opacity=".5"/>'),
};
export const levelArt = (id) => LEVEL_ART[id] || LEVEL_ART.other;
