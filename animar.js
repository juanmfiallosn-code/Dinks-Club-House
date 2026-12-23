// Se carga en <head>, antes de pintar la página: oculta lo que va a entrar con
// animación para que no parpadee. app.js lo muestra. Si app.js no llega a
// arrancar en 3 s (conexión lenta o error), se muestra todo sin animación.
if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches && "IntersectionObserver" in window) {
  document.documentElement.classList.add("animar");
  setTimeout(function () {
    document.documentElement.classList.remove("animar");
  }, 3000);
}
