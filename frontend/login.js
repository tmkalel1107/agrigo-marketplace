/* AgriGo - Login Controller */
document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('loginForm');
  const emailInput = document.getElementById('email');
  const passwordInput = document.getElementById('password');
  const togglePasswordBtn = document.getElementById('togglePassword');
  const submitBtn = document.getElementById('submitBtn');
  const errorBox = document.getElementById('errorBox');
  const errEmail = document.getElementById('err-email');
  const errPassword = document.getElementById('err-password');

  // If already logged in, redirect directly to user's role dashboard
  const currentUser = AgriGo.Auth.user;
  if (AgriGo.Auth.token && currentUser && currentUser.role) {
    window.location.href = AgriGo.Auth.homeFor(currentUser.role);
    return;
  }

  // Toggle password visibility
  if (togglePasswordBtn && passwordInput) {
    togglePasswordBtn.addEventListener('click', () => {
      const isPassword = passwordInput.type === 'password';
      passwordInput.type = isPassword ? 'text' : 'password';
      togglePasswordBtn.textContent = isPassword ? 'Hide' : 'Show';
    });
  }

  function clearErrors() {
    AgriUI.showError(errorBox, null);
    errEmail.textContent = '';
    errPassword.textContent = '';
    emailInput.classList.remove('error');
    passwordInput.classList.remove('error');
  }

  function validate() {
    clearErrors();
    let valid = true;

    const emailVal = emailInput.value.trim();
    if (!emailVal) {
      errEmail.textContent = 'Please enter your email address.';
      emailInput.classList.add('error');
      valid = false;
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
      errEmail.textContent = 'Please enter a valid email address format.';
      emailInput.classList.add('error');
      valid = false;
    }

    const passwordVal = passwordInput.value;
    if (!passwordVal) {
      errPassword.textContent = 'Please enter your password.';
      passwordInput.classList.add('error');
      valid = false;
    }

    return valid;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!validate()) return;

    AgriUI.setLoading(submitBtn, true, 'Signing in...');
    clearErrors();

    try {
      const payload = {
        email: emailInput.value.trim().toLowerCase(),
        password: passwordInput.value,
      };

      const response = await AgriGo.api.post('/auth/login', payload);

      if (response && response.success && response.token && response.user) {
        AgriGo.Auth.save(response.token, response.user);
        AgriUI.toast(`Welcome back, ${response.user.firstName}!`, 'success');
        
        // Small delay for toast visibility then redirect
        setTimeout(() => {
          window.location.href = AgriGo.Auth.homeFor(response.user.role);
        }, 350);
      } else {
        throw new Error(response.message || 'Login failed. Please check credentials.');
      }
    } catch (err) {
      AgriUI.showError(errorBox, err.message || 'Unable to sign in. Please verify your credentials.');
    } finally {
      AgriUI.setLoading(submitBtn, false);
    }
  });
});
