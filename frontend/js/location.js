/* Shared browser/device location capture for onboarding and marketplace forms. */
(function () {
  'use strict';

  function notify(message, type) {
    if (window.AgriUI && typeof AgriUI.toast === 'function') AgriUI.toast(message, type || 'info');
    else if (type === 'error' || type === 'warning') window.alert(message);
  }

  function bind({ button, addressInput, latitudeInput, longitudeInput, status } = {}) {
    const btn = typeof button === 'string' ? document.querySelector(button) : button;
    const address = typeof addressInput === 'string' ? document.querySelector(addressInput) : addressInput;
    const lat = typeof latitudeInput === 'string' ? document.querySelector(latitudeInput) : latitudeInput;
    const lng = typeof longitudeInput === 'string' ? document.querySelector(longitudeInput) : longitudeInput;
    const statusEl = typeof status === 'string' ? document.querySelector(status) : status;
    if (!btn || !navigator.geolocation) return;

    const setStatus = (message, isError) => {
      if (statusEl) {
        statusEl.textContent = message;
        statusEl.style.color = isError ? '#b3261e' : '#356b42';
      }
    };

    btn.addEventListener('click', () => {
      if (!window.isSecureContext && !['localhost', '127.0.0.1'].includes(window.location.hostname)) {
        setStatus('GPS requires HTTPS. Open the live AgriGo website.', true);
        notify('GPS is available only on HTTPS or localhost.', 'warning');
        return;
      }
      btn.disabled = true;
      const original = btn.textContent;
      btn.textContent = '🛰️ Detecting...';
      setStatus('Requesting device location…');
      navigator.geolocation.getCurrentPosition((position) => {
        const capturedLat = Number(position.coords.latitude);
        const capturedLng = Number(position.coords.longitude);
        if (lat) lat.value = capturedLat.toFixed(7);
        if (lng) lng.value = capturedLng.toFixed(7);
        if (address && !address.value.trim()) address.value = `${capturedLat.toFixed(5)}, ${capturedLng.toFixed(5)}`;
        try {
          localStorage.setItem('agrigo_location', JSON.stringify({ lat: capturedLat, lng: capturedLng, accuracy: Number(position.coords.accuracy || 0), capturedAt: new Date().toISOString() }));
        } catch (e) { /* best effort */ }
        setStatus(`GPS captured (±${Math.round(position.coords.accuracy || 0)} m). Add/edit the readable address below.`);
        btn.disabled = false;
        btn.textContent = original;
        notify('Real GPS coordinates captured.', 'success');
      }, (error) => {
        const message = error && error.code === 1
          ? 'Location permission was denied. Enable it in phone/browser settings.'
          : 'Could not detect your location. Enter the address manually.';
        setStatus(message, true);
        btn.disabled = false;
        btn.textContent = original;
        notify(message, 'warning');
      }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 });
    });
  }

  window.AgriLocation = { bind };
})();
