(() => {
  if (!isSecureContext || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(error => console.warn('Office offline page unavailable', error));

  const button = document.getElementById('install');
  if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) return;

  // Safari offers installation through its Share menu.
  if (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    button.hidden = false;
    button.onclick = () => alert('Open Clawd Office in Safari. Tap Share, then Add to Home Screen.');
  }
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    button.hidden = false;
    button.onclick = () => {
      button.hidden = true;
      button.onclick = null;
      event.prompt();
    };
  });
  window.addEventListener('appinstalled', () => { button.hidden = true; });
})();
