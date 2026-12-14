# Clima y turnos (CABA)

Página estática que responde: **¿conviene trabajar hoy en DiDi y hasta qué hora, manejando sin aire?**

- Consulta en vivo el pronóstico horario de CABA en Open-Meteo con 6 modelos: ECMWF, ICON, UKMO, GFS, Météo-France y GEM. No necesita clave de API.
- Combina los modelos: descarta valores atípicos y pondera cada modelo. La confianza sale de la dispersión entre modelos, de cuántos coinciden en la clasificación y de cuántos días faltan.
- Calcula una **temperatura de manejo** por hora: temperatura + bochorno (punto de rocío > 16 °C) + sol (radiación) − viento.
- Clasifica cada hora en verde, amarillo, rojo o peligro (tormenta, granizo, ráfagas o lluvia intensa) y evalúa el turno 1 (07–11), el mediodía y el turno 2 (15–19) por separado.
- Detecta la transición del día: cuándo empieza el calor, cuándo llega el pico, cuándo hay alivio y si queda una ventana a la noche.
- Arma el informe en texto, la comparación de modelos y un diario de jornadas que sugiere ajustar la tolerancia (a partir de 3 registros).
- Guarda la configuración, el historial y los pronósticos consultados en el navegador (localStorage). Se pueden exportar e importar en JSON.

## Usar

Abrí `index.html` en un navegador, o publicalo gratis con GitHub Pages: Settings → Pages → Deploy from branch → `main` / root.
La página se actualiza sola cada hora y al volver a abrirla después de 30 minutos.

## Archivos

- `engine.js`: motor de análisis sin dependencias del navegador (se puede probar con Node).
- `app.js`: interfaz, gráfico, historial y ajustes.
- `index.html`, `style.css`: la página.

## Límites actuales

- Las alertas del SMN no tienen una API pública con CORS: la página detecta tormentas, granizo y ráfagas a partir de los modelos y enlaza a las alertas oficiales.
- Windy y LeoMeteo no ofrecen API gratuita; los mismos modelos se obtienen de Open-Meteo.
- Los pesos de los modelos y los umbrales son parámetros iniciales: se ajustan en `engine.js` (MODELS, DEFAULTS) o desde la sección Umbrales.
