// Apply the saved theme before the first paint (a classic script, loaded before app.js).
try { const t = localStorage.getItem('theme'); if (t) document.documentElement.dataset.theme = t; } catch { /* no storage */ }
