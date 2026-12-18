import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import OverlayApp from './OverlayApp';
import './styles.css';

document.addEventListener('contextmenu', (event) => event.preventDefault(), {
  capture: true,
});

const isOverlay = new URLSearchParams(window.location.search).has('overlay');
if (isOverlay) {
  document.documentElement.classList.add('overlay-window');
  document.body.classList.add('overlay-window');
}
createRoot(document.getElementById('root')!).render(<StrictMode>{isOverlay ? <OverlayApp /> : <App />}</StrictMode>);
