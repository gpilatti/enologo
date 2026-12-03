// Deteção de plataforma e ecrã de instalação.
// Mostra só a instrução que serve ao dispositivo atual:
//   ios      -> Safari no iPhone/iPad: Partilhar > Adicionar ao ecrã principal
//   android  -> Chrome: botão que dispara o prompt nativo (ou instrução manual)
//   inapp    -> browser dentro do WhatsApp/Instagram/Facebook: abrir no browser
//   desktop  -> QR code para abrir no telemóvel
// Não aparece quando o app já está instalado (modo standalone).
(function (root) {
  'use strict';

  var deferredPrompt = null;
  root.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    // Se o browser volta a oferecer a instalação, o app foi desinstalado.
    try { localStorage.removeItem('enologo_installed'); } catch (err) {}
    root.dispatchEvent(new Event('enologo:installable'));
  });
  root.addEventListener('appinstalled', function () {
    deferredPrompt = null;
    markInstalled();
    root.dispatchEvent(new Event('enologo:installed'));
    root.Telemetry && Telemetry.track('app_installed', { variant: 'android' });
  });

  // O browser não consegue abrir o app instalado por si. Guardamos que a
  // instalação foi feita para, no browser, mostrar "abre pelo ícone" em vez
  // de continuar a experiência web.
  function markInstalled() {
    try { localStorage.setItem('enologo_installed', '1'); } catch (e) {}
  }
  function wasInstalled() {
    try { return localStorage.getItem('enologo_installed') === '1'; } catch (e) { return false; }
  }

  function ua() { return navigator.userAgent || ''; }

  function isIOS() {
    // iPadOS moderno apresenta-se como Mac com ecrã tátil.
    return /iPhone|iPad|iPod/.test(ua()) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function isAndroid() { return /Android/i.test(ua()); }

  function isStandalone() {
    return (root.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  }

  // Browsers embutidos conhecidos. O WhatsApp no iOS abre links numa vista
  // do Safari que não é detetável; por isso a instrução iOS também explica
  // como abrir no Safari se a opção não aparecer.
  function isInApp() {
    return /FBAN|FBAV|FB_IAB|Instagram|Line\/|WhatsApp|LinkedInApp|Twitter|MicroMessenger|; wv\)/i.test(ua());
  }

  function iosNonSafari() { return isIOS() && /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua()); }

  function variant() {
    if (isStandalone()) return 'installed';
    if (isInApp()) return 'inapp';
    if (isIOS()) return 'ios';
    if (isAndroid()) return 'android';
    return 'desktop';
  }

  function platform() {
    if (isIOS()) return 'ios';
    if (isAndroid()) return 'android';
    return 'desktop';
  }

  function promptInstall() {
    if (!deferredPrompt) return Promise.resolve('unavailable');
    deferredPrompt.prompt();
    return deferredPrompt.userChoice.then(function (choice) {
      deferredPrompt = null;
      if (choice && choice.outcome === 'accepted') markInstalled();
      return choice && choice.outcome;
    });
  }

  root.Install = {
    variant: variant,
    platform: platform,
    isStandalone: isStandalone,
    isIOS: isIOS,
    iosNonSafari: iosNonSafari,
    wasInstalled: wasInstalled,
    canPrompt: function () { return !!deferredPrompt; },
    promptInstall: promptInstall,
  };
})(window);
