document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('companyForm');
  const successCard = document.getElementById('successCard');

  if (window.AgriLocation) {
    AgriLocation.bind({
      button: '#btn-location',
      addressInput: '#companyLocation',
      latitudeInput: '#latitude',
      longitudeInput: '#longitude',
      status: '#location-status',
    });
  }

  const fields = [
    { id: 'companyName', req: true, msg: 'Company name is required' },
    { id: 'contactPerson', req: true, msg: 'Contact person name is required' },
    { id: 'gstNumber', req: true, pattern: /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, msg: 'Enter valid 15-character GSTIN' },
    { id: 'mobile', req: true, pattern: /^[6-9]\d{9}$/, msg: 'Enter valid 10-digit mobile number' },
    { id: 'email', req: true, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, msg: 'Enter valid business email' },
    { id: 'password', req: true, minLen: 8, msg: 'Password must be at least 8 characters' },
    { id: 'confirmPassword', req: true, match: 'password', msg: 'Passwords do not match' },
    { id: 'companyLocation', req: true, msg: 'Company location is required' },
    { id: 'productReq', req: true, msg: 'Commodity required field is required' },
    { id: 'reqQuantity', req: true, minVal: 100, msg: 'Minimum quantity requirement is 100 kg' }
  ];

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    let isValid = true;

    fields.forEach(f => {
      const el = document.getElementById(f.id);
      const errEl = document.getElementById(`err-${f.id}`);
      const val = el.value.trim();

      errEl.textContent = '';
      el.parentElement.classList.remove('invalid');

      if (f.req && !val) {
        showErr(el, errEl, f.msg);
        isValid = false;
      } else if (f.pattern && !f.pattern.test(val.toUpperCase())) {
        showErr(el, errEl, f.msg);
        isValid = false;
      } else if (f.minLen && val.length < f.minLen) {
        showErr(el, errEl, f.msg);
        isValid = false;
      } else if (f.match && val !== document.getElementById(f.match).value.trim()) {
        showErr(el, errEl, f.msg);
        isValid = false;
      } else if (f.minVal && (isNaN(val) || Number(val) < f.minVal)) {
        showErr(el, errEl, f.msg);
        isValid = false;
      }
    });

    const terms = document.getElementById('terms');
    const errTerms = document.getElementById('err-terms');
    if (!terms.checked) {
      errTerms.textContent = 'You must accept the Terms & Conditions';
      isValid = false;
    } else {
      errTerms.textContent = '';
    }

    if (isValid) {
      const btn = form.querySelector('button[type="submit"]');
      if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = 'Please wait...'; }
      const v = (id) => document.getElementById(id).value.trim();
      AgriGo.api.post('/auth/register/company', {
        companyName: v('companyName'), contactPerson: v('contactPerson'), gstNumber: v('gstNumber').toUpperCase(),
        mobile: v('mobile'), email: v('email'), password: document.getElementById('password').value,
        address: v('companyLocation'),
        latitude: Number(document.getElementById('latitude').value) || undefined,
        longitude: Number(document.getElementById('longitude').value) || undefined,
        productReq: v('productReq'), reqQuantity: v('reqQuantity'),
      })
        .then((data) => {
          AgriGo.Auth.save(data.token, data.user);
          form.classList.add('hidden');
          successCard.classList.remove('hidden');
          setTimeout(() => { window.location.href = AgriGo.Auth.homeFor(data.user.role); }, 2500);
        })
        .catch((err) => {
          // Show server errors (e.g. "This record already exists") under the form
          let box = document.getElementById('server-error');
          if (!box) {
            box = document.createElement('p');
            box.id = 'server-error';
            box.style.cssText = 'color:#b3261e;margin-top:12px;font-weight:600;';
            form.appendChild(box);
          }
          box.textContent = err.message;
          if (btn) { btn.disabled = false; btn.textContent = btn.dataset.label; }
        });
    }
  });

  function showErr(el, errEl, msg) {
    errEl.textContent = msg;
    el.parentElement.classList.add('invalid');
  }
});
