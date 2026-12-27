(function () {
  try {
    var key = 'krikbuzz-theme';
    var saved = localStorage.getItem(key);
    var theme = (saved === 'light' || saved === 'dark')
      ? saved
      : (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#f5f7f1' : '#10241c');
  } catch (e) {
    document.documentElement.dataset.theme = 'dark';
  }
})();
