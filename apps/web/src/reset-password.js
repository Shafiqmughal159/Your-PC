const apiProtocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
const resetApiBase = (() => {
  if (!window.location.port) return window.location.origin + '/api';
  if (window.location.port === '3301' || window.location.port === '3300') return window.location.origin + '/api';
  const apiPort = apiProtocol === 'https:' ? '4443' : '4000';
  return apiProtocol + '//' + window.location.hostname + ':' + apiPort + '/api';
})();
let resetToken = new URLSearchParams(window.location.search).get('token') || '';
window.history.replaceState({}, document.title, window.location.pathname);

const resetForm = document.getElementById('resetForm');
const resetMessage = document.getElementById('resetMessage');
if (!resetToken || resetToken.length > 256) {
  resetMessage.textContent = 'This reset link is missing or invalid. Request a new one.';
  resetForm.querySelector('button').disabled = true;
}

resetForm.addEventListener('submit', async event => {
  event.preventDefault();
  const password = document.getElementById('newPassword').value;
  const confirmation = document.getElementById('confirmPassword').value;
  if (password !== confirmation) {
    resetMessage.textContent = 'The passwords do not match.';
    return;
  }
  if (password.length < 12 || password.length > 128) {
    resetMessage.textContent = 'Use a password between 12 and 128 characters.';
    return;
  }
  const button = resetForm.querySelector('button');
  button.disabled = true;
  resetMessage.textContent = 'Updating password…';
  try {
    const response = await fetch(`${resetApiBase}/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: resetToken, newPassword: password })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Password reset failed.');
    resetToken = '';
    resetForm.reset();
    resetMessage.textContent = 'Password updated. Return to sign in with your new password.';
  } catch (error) {
    resetMessage.textContent = error.message;
    button.disabled = false;
  }
});
