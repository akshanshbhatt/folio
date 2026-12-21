const form = document.querySelector('form');
const code = document.querySelector('#code');
const button = document.querySelector('button');
const error = form.querySelector('[role=alert]');
form.onsubmit = async event => {
  event.preventDefault();
  if (button.disabled) return;
  error.hidden = true;
  button.disabled = true;
  try {
    const response = await fetch('/api/remote/pair', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({code:code.value}),
    });
    const result = await response.json();
    if (!response.ok) {
      error.textContent = result.error;
    } else {
      code.value = '';
      location.reload();
      return;
    }
  } catch {
    error.textContent = 'Cannot reach Studio. Check Tailscale and remote access on the host.';
  }
  error.hidden = false;
  button.disabled = false;
  code.focus();
  code.select();
};
