(function () {
  try {
    var stored = localStorage.getItem('softdock-theme');
    var theme =
      stored === 'light' || stored === 'dark'
        ? stored
        : window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0b0d0a' : '#f5f3ee');
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
