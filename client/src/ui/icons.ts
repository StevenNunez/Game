// Íconos simples en SVG (propios), para la barra y los botones.
const svg = (body: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;

export const ICON = {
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
};
