(() => {
  const form = document.getElementById('login-form');
  const username = document.getElementById('username');
  const button = document.getElementById('login-btn');
  const feedback = document.getElementById('login-feedback');
  const note = document.getElementById('login-preview-note');
  const roles = document.querySelectorAll('input[name="role"]');
  const isAdmin = () => document.querySelector('input[name="role"]:checked').value === 'admin';
  function updateRole() {
    username.placeholder = isAdmin() ? 'e.g. admin' : 'e.g. aryan';
    note.textContent = isAdmin()
      ? 'Prototype admin · Try “admin”'
      : 'Prototype login · Use sample details only';
    feedback.textContent = '';
  }

  roles.forEach((role) => role.addEventListener('change', updateRole));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = username.value.trim();
    const admin = isAdmin();
    if (!name) {
      username.focus();
      feedback.classList.add('error');
      feedback.textContent = 'Enter your username.';
      return;
    }
    button.disabled = true;
    roles.forEach((role) => { role.disabled = true; });
    feedback.classList.remove('error');
    feedback.textContent = 'Signing in…';
    try {
      const res = await fetch(admin ? '/api/admin/login' : '/api/admin/logout', admin
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: name }) }
        : { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not sign in.');
      if (admin) {
        sessionStorage.removeItem('sc_role');
        sessionStorage.removeItem('sc_user');
      } else {
        sessionStorage.setItem('sc_user', name);
        sessionStorage.setItem('sc_role', 'user');
      }
      location.href = '/home#calculator';
    } catch (error) {
      feedback.classList.add('error');
      feedback.textContent = error instanceof SyntaxError ? 'SecureCycle is unavailable right now.' : error.message;
    } finally {
      button.disabled = false;
      roles.forEach((role) => { role.disabled = false; });
    }
  });
  updateRole();
})();
