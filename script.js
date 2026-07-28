document.documentElement.classList.add('js-ready');

const sections = [...document.querySelectorAll('main section[id]')];
const menuLinks = [...document.querySelectorAll('nav a[href^="#"]')];

const updateActiveMenu = () => {
  const current = sections.find((section) => section.getBoundingClientRect().top >= -120);
  menuLinks.forEach((link) => link.toggleAttribute('aria-current', current?.id === link.hash.slice(1)));
};

window.addEventListener('scroll', updateActiveMenu, { passive: true });
updateActiveMenu();
