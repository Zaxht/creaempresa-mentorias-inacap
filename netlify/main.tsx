import { createRoot } from 'react-dom/client';
import Home from '../app/page';
import '../app/globals.css';
import './fonts.css';

const root = document.getElementById('root');
if (!root) throw new Error('No se encontró el contenedor de la aplicación.');
createRoot(root).render(<Home />);

// El ejecutable y la vista previa local tienen su propia configuración.
if (
  location.hostname === 'creaempresa-mentorias-inacap.netlify.app' &&
  'serviceWorker' in navigator
) {
  void navigator.serviceWorker
    .register('/mentorias-sw.js', { updateViaCache: 'none' })
    .catch(() => {
      // El acceso en línea sigue disponible si el navegador impide usar la caché.
    });
}
