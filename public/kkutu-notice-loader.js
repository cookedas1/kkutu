(() => {
  const mount = () => {
    if (document.getElementById('kkutu-notice-frame') || !document.body) return;

    const iframe = document.createElement('iframe');
    iframe.id = 'kkutu-notice-frame';
    iframe.src = '/kkutu_notice.html';
    iframe.setAttribute('scrolling', 'no');
    iframe.style.cssText = [
      'position:absolute',
      'top:56px',
      'left:0',
      'width:100%',
      'height:32px',
      'border:0',
      'margin:0',
      'padding:0',
      'background:transparent',
      'z-index:2147483647',
      'pointer-events:none'
    ].join(';');

    document.body.appendChild(iframe);
  };

  if (document.body) {
    mount();
  } else {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  }
})();