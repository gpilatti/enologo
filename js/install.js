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
    root.dispatchEvent(new Event('enologo:installable'));
  });
  root.addEventListener('appinstalled', function () {
    deferredPrompt = null;
    root.Telemetry && Telemetry.track('app_installed', { variant: 'android' });
  });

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
      return choice && choice.outcome;
    });
  }

  root.Install = {
    variant: variant,
    platform: platform,
    isStandalone: isStandalone,
    isIOS: isIOS,
    iosNonSafari: iosNonSafari,
    canPrompt: function () { return !!deferredPrompt; },
    promptInstall: promptInstall,
  };
})(window);
