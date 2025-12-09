(function(){
  'use strict';

  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));

  function safeQuery(selector, ctx=document) {
    try { return ctx.querySelector(selector); } catch(e){ return null; }
  }

  const loadingOverlay = document.createElement('div');
  loadingOverlay.id = 'loading-overlay';
  loadingOverlay.innerHTML = `<div class="spinner"></div>`;
  document.body.appendChild(loadingOverlay);
  function showLoading(){ loadingOverlay.classList.add('visible'); }
  function hideLoading(){ loadingOverlay.classList.remove('visible'); }
  async function fetchWithLoading(url, options){
    try{ showLoading(); const r = await fetch(url, options); return r; }
    finally { setTimeout(hideLoading, 250); }
  }

  const themeToggle = $('#theme-toggle');
  function setTheme(t){
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem('theme', t);
    if(themeToggle) themeToggle.textContent = t === 'dark' ? '☀️' : '🌙';
  }
  (function initTheme(){ const t = localStorage.getItem('theme') || 'light'; setTheme(t); })();
  if(themeToggle) themeToggle.addEventListener('click', ()=> setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'));

  window.addEventListener('load', ()=>{
    $$('.card').forEach((c, i)=>{ c.style.animationDelay = (i * 50) + 'ms'; c.classList.add('enter'); });
    document.documentElement.classList.add('loaded');
  });

  document.addEventListener('click', async (e)=>{
    const btn = e.target.closest('.reaction-btn, .react-comment-btn');
    if(!btn) return;
    e.preventDefault();
    const isComment = btn.classList.contains('react-comment-btn');
    const id = btn.dataset.id;
    const reaction = btn.dataset.reaction;
    if(!id || !reaction) return;
    const url = isComment ? `/react/comment/${id}` : `/react/confession/${id}`;
    try {
      const res = await fetchWithLoading(url, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({reaction})
      });
      if(!res.ok) throw new Error("Network error");
      const j = await res.json();
      $$( (isComment ? ".react-comment-btn" : ".reaction-btn") + `[data-id="${id}"]` ).forEach(el=>{
        const emo = el.dataset.reaction;
        const span = el.querySelector(".count");
        if(span) span.textContent = j.counts?.[emo] || 0;
        el.classList.add("pulsed");
        setTimeout(()=> el.classList.remove("pulsed"), 600);
      });
    } catch(err){ console.error(err); alert("Unable to react. Try again."); }
  });

  document.addEventListener('submit', async (e)=>{
    const form = e.target;
    if(!form.classList || !form.classList.contains("ajax-form")) return;
    if(form.dataset.otp === "true") return; // OTP forms are handled by OTP module
    e.preventDefault();
    const action = form.action || window.location.href;
    const method = (form.method || "POST").toUpperCase();
    const data = new FormData(form);
    try{
      const res = await fetchWithLoading(action, {method, body: data});
      if(res.redirected){ window.location = res.url; return; }
      const text = await res.text();
      const parser = new DOMParser();
      const doc = parser.parseFromString(text, "text/html");
      const newMain = doc.querySelector("main") || doc.body;
      const oldMain = document.querySelector("main");
      if(newMain && oldMain){
        oldMain.replaceWith(newMain);
        newMain.querySelectorAll('.card').forEach((c,i)=>{ c.style.animationDelay = (i*40)+'ms'; c.classList.add('enter'); });
      } else window.location.reload();
    }catch(err){ console.error(err); }
  });

  document.addEventListener('click', (e)=>{
    const a = e.target.closest('a');
    if(!a) return;
    const href = a.getAttribute('href') || '';
    if(href.startsWith('http') || href.startsWith('#') || a.target) return;
    if(a.dataset.noTransition) return;
    e.preventDefault();
    document.documentElement.classList.add('page-exit');
    setTimeout(()=> window.location = href, 300);
  });

  /* ---------------------------------------------------------
       OTP MODULE — UPDATED (IDs fixed: otp_session_form / otp_session_modal)
  ---------------------------------------------------------*/
  (function(){
    const MODAL_ID = '#otp-modal';
    const OTP_FORM_ID = '#otp-form';
    const OTP_INPUT_ID = '#otp_input';
    const OTP_STATUS_ID = '#otp-status';
    const OTP_MODAL_SESSION_ID = '#otp_session_modal'; // modal hidden input id
    const OTP_FORM_SESSION_ID = '#otp_session_form';   // form hidden input id (per form)
    const RESEND_BTN_ID = '#resend-otp';
    const MODAL_CLOSE_SEL = '.modal-close';

    const modalEl = safeQuery(MODAL_ID);
    const modalForm = safeQuery(OTP_FORM_ID);
    const otpInput = safeQuery(OTP_INPUT_ID);
    const otpStatus = safeQuery(OTP_STATUS_ID);
    const modalSessionInput = safeQuery(OTP_MODAL_SESSION_ID);
    const resendBtn = safeQuery(RESEND_BTN_ID);

    if(!modalEl || !modalForm || !otpInput) return;
    if(window.__otpModuleInitialized) return;
    window.__otpModuleInitialized = true;

    window.__pendingOTP = null;

    function openModal(){ modalEl.setAttribute('aria-hidden','false'); setTimeout(()=>otpInput.focus(),50); setOtpStatus('',false); }
    function closeModal(){ modalEl.setAttribute('aria-hidden','true'); setOtpStatus('',false); otpInput.value=''; }

    function setOtpStatus(msg, isError){
      if(!otpStatus) return;
      otpStatus.textContent = msg || '';
      otpStatus.style.color = isError ? 'var(--danger,#c62)' : 'var(--muted,#6b7280)';
    }

    document.addEventListener('click', (e)=>{
      if(e.target.matches(MODAL_CLOSE_SEL) || e.target === modalEl){
        e.preventDefault();
        closeModal();
        window.__pendingOTP = null;
      }
    });

    document.addEventListener('keydown', (e)=>{
      if(e.key === 'Escape'){
        closeModal();
        window.__pendingOTP = null;
      }
    });

    function extractIdentifierFromForm(form){
      if(!form) return null;
      const email=form.querySelector('input[name="email"]')?.value?.trim();
      if(email) return email;
      const username=form.querySelector('input[name="username"]')?.value?.trim();
      if(username) return username;
      return null;
    }

    async function sendOtpToServer(identifier){
      try{
        const res = await fetchWithLoading('/send-otp',{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({identifier})
        });
        return await res.json();
      }catch(e){
        console.error(e);
        return {success:false,message:'Network error'};
      }
    }

    async function resendOtp(sessionId){
      if(!sessionId) return {success:false,message:'Missing session'};
      try{
        const res=await fetchWithLoading('/resend-otp',{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({session_id:sessionId})
        });
        return await res.json();
      }catch(e){
        console.error(e);
        return {success:false,message:'Network error'};
      }
    }

    /* --------------------------
         OTP REQUEST HOOK (automatic on submit)
    ---------------------------*/
    document.addEventListener('submit', async (e)=>{
      const form = e.target;
      if(!form || !form.dataset) return;
      if(form.dataset.otp !== "true") return;

      e.preventDefault();

      // if already verified, allow native submit.
      if(form.querySelector('input[name="otp_verified"]')?.value === '1'){
        form.submit();
        return;
      }

      const identifier = extractIdentifierFromForm(form);
      if(!identifier){
        alert("Please fill your email (or username) before requesting an OTP.");
        return;
      }

      setOtpStatus('Sending code…', false);
      const j = await sendOtpToServer(identifier);

      if(!j?.success){
        setOtpStatus('Failed to send OTP: '+(j.message||'unknown'), true);
        return;
      }

      const sid = j.session_id || j.session || j.sessionId || null;
      if(!sid){
        setOtpStatus('Server did not provide session id.', true);
        return;
      }

      // set the modal session input
      if(modalSessionInput) modalSessionInput.value = sid;

      // set the *form's* session hidden input (we expect the form to contain an input with id otp_session_form)
      const origSessionInput = form.querySelector(OTP_FORM_SESSION_ID) || form.querySelector('input[name="otp_session"]');
      if(origSessionInput) origSessionInput.value = sid;

      // build pending payload
      window.__pendingOTP = {
        formEl: form,
        action: form.action || window.location.href,
        method: (form.method || 'POST').toUpperCase(),
        sessionId: sid
      };

      setOtpStatus('Code sent. Check your email.', false);
      openModal();
    });

    /* --------------------------
         OTP VERIFY
    ---------------------------*/
    modalForm.addEventListener('submit', async (e)=>{
      e.preventDefault();
      setOtpStatus('', false);

      const otp = otpInput.value?.trim();
      const sessionId = modalSessionInput?.value || window.__pendingOTP?.sessionId;

      if(!otp){
        setOtpStatus('Enter the 6-digit code.', true);
        return;
      }
      if(!sessionId){
        setOtpStatus('Missing OTP session. Re-send the code.', true);
        return;
      }

      const submitBtn = modalForm.querySelector('button[type="submit"]');
      if(submitBtn) submitBtn.disabled = true;
      if(resendBtn) resendBtn.disabled = true;

      setOtpStatus('Verifying…', false);

      try{
        const res = await fetchWithLoading('/verify-otp',{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({session_id:sessionId, otp})
        });

        const j = await res.json();

        if(!j?.verified){
          setOtpStatus(j.message || 'Incorrect code.', true);
          if(submitBtn) submitBtn.disabled = false;
          if(resendBtn) resendBtn.disabled = false;
          return;
        }

        setOtpStatus('Verified — finishing…', false);

        const pending = window.__pendingOTP;
        if(!pending){
          closeModal();
          if(submitBtn) submitBtn.disabled = false;
          if(resendBtn) resendBtn.disabled = false;
          return;
        }

        const origForm = pending.formEl;

        // Rebuild FormData fresh from form element
        const fd = new FormData(origForm);
        fd.set('otp_session', sessionId);
        fd.set('otp_verified', '1');

        // update visible hidden fields if present
        const origOtpVerifiedInput = origForm.querySelector('input[name="otp_verified"]');
        if(origOtpVerifiedInput) origOtpVerifiedInput.value='1';

        const origOtpSessionInput = origForm.querySelector(OTP_FORM_SESSION_ID) || origForm.querySelector('input[name="otp_session"]');
        if(origOtpSessionInput) origOtpSessionInput.value=sessionId;

        const submitRes = await fetchWithLoading(pending.action, {
          method: pending.method,
          body: fd
        });

        const ct = submitRes.headers.get('content-type') || '';
        if(ct.includes('application/json')){
          const result = await submitRes.json();
          if(result.success){
            window.location = result.next || result.redirect_url || '/';
            return;
          }
          alert("Server: " + (result.message || "Operation failed"));
          setOtpStatus('Failed: ' + (result.message || 'Unknown'), true);
          if(submitBtn) submitBtn.disabled=false;
          if(resendBtn) resendBtn.disabled=false;
          return;
        }

        if(submitRes.redirected){
          window.location = submitRes.url;
          return;
        }

        const html = await submitRes.text();
        const parser = new DOMParser();
        const doc = parser.parseFromString(html,'text/html');
        const newMain = doc.querySelector('main') || doc.body;
        const oldMain = document.querySelector('main');

        if(newMain && oldMain){
          oldMain.replaceWith(newMain);
          closeModal();
          window.__pendingOTP = null;
          if(submitBtn) submitBtn.disabled=false;
          if(resendBtn) resendBtn.disabled=false;
          return;
        }

        window.location.reload();

      } catch(err){
        console.error(err);
        setOtpStatus('Verification failed (network).', true);
      } finally {
        if(submitBtn) submitBtn.disabled = false;
        if(resendBtn) resendBtn.disabled = false;
      }
    });

    /* --------------------------
         RESEND OTP
    ---------------------------*/
    if(resendBtn){
      resendBtn.addEventListener('click', async (e)=>{
        e.preventDefault();

        const sessionId = modalSessionInput?.value || window.__pendingOTP?.sessionId;
        if(!sessionId){
          setOtpStatus('No session to resend. Submit the original form again.', true);
          return;
        }

        setOtpStatus('Resending…', false);

        const j = await resendOtp(sessionId);
        if(!j?.success){
          setOtpStatus('Resend failed: '+(j.message||'unknown'), true);
          return;
        }

        const newSid = j.session_id || j.session || sessionId;

        if(modalSessionInput) modalSessionInput.value = newSid;
        if(window.__pendingOTP) window.__pendingOTP.sessionId = newSid;

        const orig = window.__pendingOTP?.formEl;
        if(orig){
          const s = orig.querySelector(OTP_FORM_SESSION_ID) || orig.querySelector('input[name="otp_session"]');
          if(s) s.value = newSid;
        }

        setOtpStatus('Code resent — check your email.', false);
      });
    }

  })();

})();

// ======================================================
// FORGOT PASSWORD FLOW (FIXED ENDPOINTS)
// ======================================================

// Open forgot password modal
document.getElementById("forgotPasswordLink").addEventListener("click", (e) => {
    e.preventDefault();
    document.getElementById("forgotPasswordModal").classList.remove("hidden");
});

// Close modals
document.querySelectorAll(".modal-close").forEach(btn => {
    btn.addEventListener("click", () => {
        btn.closest(".modal").classList.add("hidden");
    });
});

// Send OTP for password reset
document.getElementById("forgotSendOtp").addEventListener("click", async () => {
    const email = document.getElementById("forgotEmail").value.trim();
    const errorBox = document.getElementById("forgotError");

    if (!email) {
        errorBox.textContent = "Please enter your email.";
        return;
    }

    try {
        const res = await fetch("/forgot-password/send-otp", {   // FIXED
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({ email })
        });

        const data = await res.json();

        if (data.success) {
            sessionStorage.setItem("forgot_otp_session", data.session_id);

            document.getElementById("forgotPasswordModal").classList.add("hidden");
            document.getElementById("otp-modal").classList.remove("hidden");
        } else {
            errorBox.textContent = data.message || "Unable to send reset code.";
        }
    } catch (err) {
        errorBox.textContent = "Server error.";
    }
});

// This will be called by backend response after OTP verification
window.startForgotPasswordFlow = function () {
    document.getElementById("otp-modal").classList.add("hidden");
    document.getElementById("resetPasswordModal").classList.remove("hidden");
};

// Reset password
document.getElementById("resetPasswordBtn").addEventListener("click", async () => {
    const pass = document.getElementById("newPassword").value;
    const confirm = document.getElementById("confirmPassword").value;
    const errorBox = document.getElementById("resetError");

    if (pass !== confirm) {
        errorBox.textContent = "Passwords do not match.";
        return;
    }

    const otpSession = sessionStorage.getItem("forgot_otp_session");

    const res = await fetch("/forgot-password/reset", {   // FIXED
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({ session_id: otpSession, password: pass })
    });

    const data = await res.json();

    if (data.success) {
        alert("Password successfully reset.");
        location.reload();
    } else {
        errorBox.textContent = data.message || "Unable to reset password.";
    }
});


// ======================================================
// FORGOT PASSWORD SYSTEM
// ======================================================

// Open the forgot password modal
const forgotLink = document.getElementById("forgotPasswordLink");
if (forgotLink) {
    forgotLink.addEventListener("click", (e) => {
        e.preventDefault();
        document.getElementById("forgotPasswordModal").classList.remove("hidden");
    });
}

// Close any modal when X is clicked
document.querySelectorAll(".modal-close").forEach(btn => {
    btn.addEventListener("click", () => {
        btn.closest(".modal").classList.add("hidden");
    });
});

// SEND OTP for password reset
document.getElementById("forgotSendOtp").addEventListener("click", async () => {
    const email = document.getElementById("forgotEmail").value.trim();
    const errorBox = document.getElementById("forgotError");

    if (!email) {
        errorBox.textContent = "Please enter your email.";
        return;
    }

    try {
        const res = await fetch("/forgot-password/send-otp", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email })
        });

        const data = await res.json();

        if (data.success) {
            sessionStorage.setItem("forgot_otp_session", data.session_id);

            // Close forgot modal -> open OTP modal
            document.getElementById("forgotPasswordModal").classList.add("hidden");
            document.getElementById("otp-modal").classList.remove("hidden");
        } else {
            errorBox.textContent = data.message || "Unable to send reset code.";
        }
    } catch (err) {
        errorBox.textContent = "Server error. Try again.";
    }
});

// BACKEND WILL CALL THIS after OTP verification
// (your /verify-otp returns next:"reset_password")
window.startForgotPasswordFlow = function () {
    document.getElementById("otp-modal").classList.add("hidden");
    document.getElementById("resetPasswordModal").classList.remove("hidden");
};

// RESET PASSWORD
document.getElementById("resetPasswordBtn").addEventListener("click", async () => {
    const pass = document.getElementById("newPassword").value;
    const confirm = document.getElementById("confirmPassword").value;
    const errorBox = document.getElementById("resetError");

    if (pass !== confirm) {
        errorBox.textContent = "Passwords do not match.";
        return;
    }

    const otpSession = sessionStorage.getItem("forgot_otp_session");

    const res = await fetch("/forgot-password/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            session_id: otpSession,
            password: pass
        })
    });

    const data = await res.json();

    if (data.success) {
        alert("Password reset successful.");
        location.reload();
    } else {
        errorBox.textContent = data.message || "Could not reset password.";
    }
});

// ================================
// OPEN FORGOT PASSWORD MODAL
// ================================
document.getElementById("forgotPasswordLink").addEventListener("click", function (e) {
    e.preventDefault();
    document.getElementById("forgotPasswordModal").classList.remove("hidden");
    document.getElementById("forgotError").textContent = "";
});

// ================================
// CLOSE MODALS
// ================================
document.querySelectorAll(".modal-close").forEach(btn => {
    btn.addEventListener("click", () => {
        document.querySelectorAll(".modal").forEach(m => m.classList.add("hidden"));
    });
});

// (OPTIONAL) Close when clicking outside panel
document.querySelectorAll(".modal").forEach(modal => {
    modal.addEventListener("click", (e) => {
        if (e.target === modal) {
            modal.classList.add("hidden");
        }
    });
});
