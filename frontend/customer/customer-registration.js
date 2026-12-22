document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('customerForm');
  const successCard = document.getElementById('successCard');

  if (window.AgriLocation) {
    AgriLocation.bind({
      button: '#btn-location',
      addressInput: '#location',
      latitudeInput: '#latitude',
      longitudeInput: '#longitude',
      status: '#location-status',
    });
  }

  const fields = [
    { id: 'firstName', req: true, msg: 'First name is required' },
    { id: 'lastName', req: true, msg: 'Last name is required' },
    { id: 'mobile', req: true, pattern: /^[6-9]\d{9}$/, msg: 'Enter valid 10-digit mobile number' },
    { id: 'email', req: true, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, msg: 'Enter valid email address' },
    { id: 'password', req: true, minLen: 8, msg: 'Password must be at least 8 characters' },
    { id: 'confirmPassword', req: true, match: 'password', msg: 'Passwords do not match' },
    { id: 'location', req: true, msg: 'Delivery location is required' }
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
      } else if (f.pattern && !f.pattern.test(val)) {
        showErr(el, errEl, f.msg);
        isValid = false;
      } else if (f.minLen && val.length < f.minLen) {
        showErr(el, errEl, f.msg);
        isValid = false;
      } else if (f.match && val !== document.getElementById(f.match).value.trim()) {
        showErr(el, errEl, f.msg);
        isValid = false;
      }
    });

    const terms = document.getElementById('terms');
    const errTerms = document.getElementById('err-terms');
    if (!terms.checked) {
      errTerms.textContent = 'You must agree to the Terms & Conditions';
      isValid = false;
    } else {
      errTerms.textContent = '';
    }

    if (isValid) {
      const btn = form.querySelector('button[type="submit"]');
      if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = 'Please wait...'; }
      const v = (id) => document.getElementById(id).value.trim();
      AgriGo.api.post('/auth/register/buyer', {
        firstName: v('firstName'), lastName: v('lastName'), mobile: v('mobile'), email: v('email'),
        password: document.getElementById('password').value,
        location: v('location'),
        latitude: Number(document.getElementById('latitude').value) || undefined,
        longitude: Number(document.getElementById('longitude').value) || undefined,
        interests: Array.from(document.querySelectorAll('input[name=interest]:checked')).map((c) => c.value),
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
