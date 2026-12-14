(() => {
  const CSS_HREF = '/lobby/popup/help/help-modal.css';
  const HTML_SRC = '/lobby/popup/help/help-modal.html';
  let loadingPromise = null;

  function ensureStylesheet() {
    if (document.querySelector(`link[href="${CSS_HREF}"]`)) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = CSS_HREF;
    document.head.appendChild(link);
  }

  function setActiveNav(targetId) {
    const modal = document.getElementById('kkutu-help-modal');
    if (!modal) return;
    modal.querySelectorAll('[data-help-target]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-help-target') === targetId);
    });
  }

  function scrollToSection(targetId) {
    const contentEl = document.getElementById('kkutu-help-content');
    const targetEl = document.getElementById(targetId);
    if (!contentEl || !targetEl) return;

    const topOffset = targetEl.offsetTop - contentEl.offsetTop - 8;
    contentEl.scrollTo({
      top: Math.max(0, topOffset),
      behavior: 'smooth'
    });
    setActiveNav(targetId);
  }

  function bindEvents(modal) {
    if (modal.dataset.bound === 'true') return;
    modal.dataset.bound = 'true';

    modal.querySelectorAll('[data-help-close="true"]').forEach((el) => {
      el.addEventListener('click', () => closeHelpModal());
    });

    modal.querySelectorAll('[data-help-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-help-target');
        if (targetId) scrollToSection(targetId);
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal.classList.contains('is-open')) {
        closeHelpModal();
      }
    });
  }

  async function ensureHelpModal() {
    ensureStylesheet();
    let modal = document.getElementById('kkutu-help-modal');
    if (modal) {
      bindEvents(modal);
      return modal;
    }

    if (!loadingPromise) {
      loadingPromise = fetch(HTML_SRC, { cache: 'no-store' })
        .then((res) => {
          if (!res.ok) throw new Error('도움말 템플릿 로드 실패');
          return res.text();
        })
        .then((html) => {
          const wrapper = document.createElement('div');
          wrapper.innerHTML = html.trim();
          const el = wrapper.firstElementChild;
          document.body.appendChild(el);
          bindEvents(el);
          return el;
        })
        .finally(() => {
          loadingPromise = null;
        });
    }

    return loadingPromise;
  }

  async function openHelpModal(sectionId = 'sec-kkutu') {
    const modal = await ensureHelpModal();
    if (!modal) return;
    modal.classList.add('is-open');
    const contentEl = document.getElementById('kkutu-help-content');
    if (contentEl) {
      contentEl.scrollTop = 0;
    }
    setActiveNav(sectionId);
    if (sectionId && sectionId !== 'sec-kkutu') {
      setTimeout(() => scrollToSection(sectionId), 40);
    }
  }

  function closeHelpModal() {
    const modal = document.getElementById('kkutu-help-modal');
    if (!modal) return;
    modal.classList.remove('is-open');
  }

  window.openHelpModal = openHelpModal;
  window.closeHelpModal = closeHelpModal;
})();