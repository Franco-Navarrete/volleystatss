# Roadmap
- [x] Corregir Finta para sumar punto al atacante y cerrar la jugada; pruebas de recepción, contraataque y marcador aprobadas.

- [x] Add secure coach-to-team assignments.
- [x] Add revocable registration links per team.
- [x] Add public player registration form with automatic roster entry.
- [x] Add coach link controls to Teams.
- [x] Add coach assignment controls to Administration.
- [x] Verify permissions, validation, desktop/mobile rendering, and build.

## RallyStats Player
- [x] Fase 1: vincular cuentas con jugadoras del plantel (aprobar/vincular/desvincular).
- [x] Fase 2: estadísticas automáticas en el panel de jugadora.
- [x] Fase 3: evolución, temporadas e historial deportivo.
- [x] Fase 4: perfil público /player/<alias>, privacidad, QR y WhatsApp.
- [ ] Fase 5: clips, mediciones físicas, logros, perfil verificado.
- [ ] Fase 6: El Ocampense (sin integración existente, esperando definición del usuario), auditoría, revisión general.
- [x] Club owner puede crear categorías (hereda club propio o de equipos asignados)

## Vista de entrenador en vivo
- [x] Revisar scouting, estadísticas, permisos y sincronización existentes.
- [x] Acordar implementación segura sin alterar cancha ni registros históricos.
- [x] Incorporar consulta independiente, filtros, alertas con evidencia y observaciones.
- [x] Confirmar persistencia, idempotencia, auditoría y recuperación de conexión.
- [x] Probar dos pantallas, correcciones, reintentos y observaciones auditadas con administrador.
- [ ] Validar la consulta con sesiones de dos entrenadores (bloqueado: falta autorización para probar esas cuentas).

## Modalidades de scouting
- [x] Corregir y verificar bloqueo de scouting para equipos del club asignado sin cambiar permisos de sesiones compartidas.
- [x] Vista de entrenador disponible desde scouting autorizado sin activar consulta compartida, con elección de vista sin perder el rally.
- [x] Modalidad individual/compartido por sesión (scouting_mode) y tabla de participantes con permisos por sesión.
- [x] RPC live_match_permissions y commit/observaciones gobernados por permisos efectivos.
- [x] Selección de modalidad al habilitar, indicador de modalidad y permisos en la vista del entrenador.
- [x] Probado: permisos por rol (estadista/entrenador/observador), commit permitido solo con permiso de carga, diálogo e indicador en pantalla.

## Correcciones de scouting
- [x] Analizar rotación, formaciones y ambos flujos de contactos.
- [x] Separar validación reglamentaria de distribución táctica y garantizar seis jugadoras en el motor.
- [x] Configurar receptoras y responsabilidades por equipo y rotación.
- [x] Continuar recepción negativa con segundo toque y atacante reales en ambos flujos.
- [x] Probar rotación, formaciones, continuidad y estadísticas con pruebas automáticas.
- [ ] Recorrer en pantalla una recepción negativa completa en un partido en vivo (falta un partido de prueba; no se cargan puntos en partidos reales).

## Segunda fase de correcciones de scouting
- [x] A/B: una sola ventana de jugada y recepción por teclado sin duplicados.
- [x] C: bloqueo ganador como punto y estadística de la bloqueadora.
- [x] D: finta de acción rápida como ataque.
- [x] E: pelota directa al campo rival dentro del flujo.
- [x] F/G: mínimo de una receptora y editor con las seis jugadoras en cancha.
- [x] Nueva ronda de pruebas en pantalla y regresión (100 comprobaciones en pantalla y 63 de reglas aprobadas).
- [ ] Probar guardado en la nube, teléfono, sesión compartida y cambio de set (requiere un partido de prueba propio; no se cargan puntos en partidos reales).
