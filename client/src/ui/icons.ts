// Íconos simples en SVG (propios), para la barra y los botones.
const svg = (body: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;

export const ICON = {
  madera: svg('<rect x="3" y="11" width="18" height="5" rx="2.5" fill="#8a5a32"/><rect x="5" y="6" width="15" height="5" rx="2.5" fill="#a86c3c"/><circle cx="19" cy="13.5" r="2" fill="#d9a46c"/><circle cx="18" cy="8.5" r="2" fill="#e0b07a"/>'),
  fogon: svg('<path d="M3 20h18L12 6z" fill="#7a5a3a"/><path d="M12 9l6 11H6z" fill="#a8794c"/><path d="M12 19c-2 0-3-1.5-2-3.5.5 1 1.3 1.2 1.3 0 0-1.5 1-2.5 1.7-3 0 1.5 2 2.3 2 4.2 0 1.4-1.2 2.3-3 2.3z" fill="#ffb347"/>'),
  barca: svg('<path d="M3 14h18l-3 5H6z" fill="#8a5a32"/><path d="M12 3v11" stroke="#d6d2c8" stroke-width="1.5"/><path d="M12.5 4l6 8h-6z" fill="#f1e6c8"/>'),
  colonia: svg('<path d="M5 20V9l5-4 5 4v11z" fill="#a8794c"/><path d="M4 9.5L10 4l6 5.5" stroke="#f1e6c8" stroke-width="1.6" fill="none"/><path d="M17 20V5" stroke="#d6d2c8" stroke-width="1.4"/><path d="M17.5 5.5h4l-1 2 1 2h-4z" fill="#d9643a"/>'),
  trofeo: svg('<path d="M7 4h10v5a5 5 0 0 1-10 0z" fill="#f2c94c"/><path d="M7 6H4c0 3 1.5 4.5 3.5 4.5M17 6h3c0 3-1.5 4.5-3.5 4.5" stroke="#f2c94c" stroke-width="1.5" fill="none"/><path d="M10.5 14h3v3h-3zM8 17h8v3H8z" fill="#c9a23a"/>'),
  guia: svg('<path d="M4 5c3-1 6-1 8 1v13c-2-2-5-2-8-1z" fill="#f1e6c8"/><path d="M20 5c-3-1-6-1-8 1v13c2-2 5-2 8-1z" fill="#d9cba6"/><path d="M14 9h4M14 12h4" stroke="#8a6a1c" stroke-width="1.2"/>'),
  oro: svg('<ellipse cx="12" cy="16" rx="8" ry="4" fill="#8a6a1c"/><path d="M6 15l2-5 4-2 4 2 2 5-6 2z" fill="#f2c94c"/><path d="M8 10l4-2 2 3-4 2z" fill="#fff1b0"/>'),
  piedra: svg('<path d="M4 17l2-7 6-4 6 3 2 8z" fill="#bdb3a1"/><path d="M6 10l6-4 2 5-5 2z" fill="#ddd5c6"/>'),
  sal: svg('<path d="M4 18l8-11 8 11z" fill="#f4f1ea"/><path d="M12 7l3 11H9z" fill="#d9d4c8"/>'),
  cobre: svg('<ellipse cx="12" cy="14" rx="8" ry="5" fill="#5d5148"/><circle cx="9" cy="13" r="2" fill="#e07b39"/><circle cx="14" cy="15" r="1.6" fill="#e07b39"/><circle cx="15" cy="11.5" r="1.2" fill="#f0a060"/>'),
  viveres: svg('<path d="M3 12c3-4 9-5 13-2l4-3v10l-4-3c-4 3-10 2-13-2z" fill="#9fc7d8"/><circle cx="7" cy="11" r="1.1" fill="#123"/>'),
  gente: svg('<circle cx="9" cy="7" r="3" fill="#e8c9a2"/><path d="M4 20c0-5 3-8 5-8s5 3 5 8z" fill="#d9643a"/><circle cx="16.5" cy="8.5" r="2.4" fill="#e8c9a2"/><path d="M13 20c0-4 2-6.5 3.5-6.5S20 16 20 20z" fill="#b2502c"/>'),
  guerreros: svg('<path d="M5 19L17 7l2-3-3 2L4 18z" fill="#d6d2c8"/><path d="M4 18l2 2 2-1-3-3z" fill="#8a6440"/><path d="M19 19L7 7 5 4l3 2 12 12z" fill="#bfb9ad"/>'),
  puerto: svg('<path d="M3 20h18M5 20v-7l4-3 4 3v7M13 20v-9l4-3 4 3v9" stroke="#f1e6c8" stroke-width="1.8" fill="none"/>'),
  mundo: svg('<path d="M3 15c3-1 4-5 8-5s5 3 10 2v8H3z" fill="#c9ab79"/><path d="M3 17c4 1 8-1 12 0s4 1 6 0v3H3z" fill="#3a9ab0"/>'),
  expedicion: svg('<path d="M4 18h13l3-4H7z" fill="#8f6a44"/><path d="M11 4v10M11 5l6 7h-6z" stroke="#f1e6c8" stroke-width="1.6" fill="#efe4cc"/>'),
  guarida: svg('<path d="M6 3v18" stroke="#ddd" stroke-width="1.8"/><path d="M7 4h12l-3 4 3 4H7z" fill="#222"/><path d="M7 8h10" stroke="#c0392b" stroke-width="1.6"/>'),
  cronica: svg('<path d="M5 4h11l3 3v13H5z" fill="#e8dcc0"/><path d="M8 9h8M8 12h8M8 15h5" stroke="#7a6a4f" stroke-width="1.3"/>'),
  gestion: svg('<circle cx="12" cy="12" r="3.2" fill="none" stroke="#f1e6c8" stroke-width="1.8"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" stroke="#f1e6c8" stroke-width="1.8"/>'),
  sonido: svg('<path d="M4 9h4l5-4v14l-5-4H4z" fill="#f1e6c8"/><path d="M16 8.5c1.5 1.8 1.5 5.2 0 7M18.5 6c3 3.3 3 8.7 0 12" stroke="#f1e6c8" stroke-width="1.6" fill="none" stroke-linecap="round"/>'),
  mudo: svg('<path d="M4 9h4l5-4v14l-5-4H4z" fill="#9a8f78"/><path d="M16 9l5 6M21 9l-5 6" stroke="#e07a5f" stroke-width="1.8" stroke-linecap="round"/>'),
  regalo: svg('<rect x="4" y="10" width="16" height="10" rx="1.5" fill="#c0563a"/><rect x="3" y="7" width="18" height="4" rx="1" fill="#e07a5f"/><path d="M12 7v13" stroke="#ffd27a" stroke-width="2.2"/><path d="M12 7c-2-4-6-3-5-1s5 1 5 1c2-4 6-3 5-1s-5 1-5 1" fill="none" stroke="#ffd27a" stroke-width="1.6"/>'),
  cofradia: svg('<circle cx="7" cy="8" r="2.6" fill="#e0b07a"/><circle cx="17" cy="8" r="2.6" fill="#e0b07a"/><circle cx="12" cy="6.5" r="2.8" fill="#ffd27a"/><path d="M2.5 19c.5-4 2.4-6 4.5-6s3 1 3.4 2M21.5 19c-.5-4-2.4-6-4.5-6s-3 1-3.4 2" fill="#a86c3c"/><path d="M6.5 20c.6-5 2.8-7.5 5.5-7.5s4.9 2.5 5.5 7.5z" fill="#d9643a"/>'),
  centrar: svg('<circle cx="12" cy="12" r="6.5" fill="none" stroke="#f1e6c8" stroke-width="1.8"/><circle cx="12" cy="12" r="2.2" fill="#ffd27a"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="#f1e6c8" stroke-width="1.8" stroke-linecap="round"/>'),
};
