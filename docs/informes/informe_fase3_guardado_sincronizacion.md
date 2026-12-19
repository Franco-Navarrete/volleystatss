# Informe final — Fase 3: estabilidad del guardado, persistencia y sincronización
**Partido de prueba:** Club Banco Nación Primera vs. Club Unión Eléctrica · **Fecha:** 19/12/2026 (UTC) · **Validación final:** sin modificaciones de código

## 1. Conclusión
**La sincronización NO puede declararse estable todavía.** De las dos correcciones pendientes, una quedó verificada y la otra no:

| Corrección | Resultado en la nueva ejecución |
|---|---|
| 1. Tras un corte de conexión, la copia general del partido quedaba una acción atrás | **Verificada.** Sesión, copia general y dispositivos terminaron con las mismas 62 acciones y 20–20. |
| 2. La vista de entrenador intentaba guardar las ligas de la cuenta | **No verificada: sigue ocurriendo.** Además se identificó la causa y un caso nuevo con equipos (sección 4). |

Ningún dato fuera del partido de prueba cambió: la prueba bloqueó esos envíos antes de que llegaran a la nube.

## 2. Resumen de pruebas
| Prueba | Aprobadas | Total |
|---|---|---|
| Guardado, recarga, reintentos y corte de conexión (ejecución anterior de esta fase) | 21 | 21 |
| Dos dispositivos con la misma cuenta (ejecución anterior de esta fase) | 15 | 15 |
| Sesión compartida, nueva ejecución | 12 | 14 |
| Pruebas internas de reglas | 77 | 77 |

La nueva ejecución de sesión compartida se interrumpió antes de sus últimas comprobaciones en pantalla (sección 6); esas comprobaciones se completaron consultando la nube directamente (sección 5).

## 3. Causas encontradas en la Fase 3 (comprobadas)
- La primera acción después de abrir no se enviaba por un error en el arranque de la sincronización.
- Cada acción descargaba y reenviaba todos los partidos de la cuenta (2,9 MB de ida y 2,9 MB de vuelta).
- Un guardado rechazado se ignoraba: sin reintento ni aviso.
- La cuenta administradora descargaba todas las cuentas (14 MB) cada 8 segundos.
- Entre dos dispositivos ganaba el último en guardar, sin detectar el conflicto.

**Hipótesis (no comprobada):** los guardados lentos en sesión compartida se deben a que cada guardado todavía reescribe en la base el registro completo de la cuenta (2,9 MB), y compite con la confirmación de la sesión.

## 4. Fallas abiertas
### 4.1 Guardado indebido de ligas y equipos en un dispositivo sin datos previos (grave, no corregida)
- **Qué pasa:** en un navegador que abre la app por primera vez, la app completa ligas y equipos con datos resumidos antes de terminar de leer la nube. El guardado nuevo toma esos datos resumidos como un cambio local y trata de enviarlos.
- **Vista de entrenador:** intentó guardar las 24 ligas quitando el modo de estadísticas de dos de ellas: «Centro Voley» (entrenador) y «Femenino» (liga). 10 intentos en la nueva ejecución.
- **Pantalla de carga con sesión compartida, dispositivo nuevo:** intentó guardar los dos equipos del partido sin liga, categoría, club, género ni dueño. 5 intentos.
- **Efecto real:** ninguno en la nube, porque la prueba bloqueó los 15 envíos; ligas y equipos siguen idénticos al respaldo. Sin ese bloqueo, esos datos se habrían perdido en la cuenta.
- **Origen:** es una regresión del guardado nuevo de esta fase, no un comportamiento anterior como se informó antes.
- **Corrección propuesta (requiere autorización):** no tomar como cambio local nada de lo ocurrido antes de terminar la lectura inicial de la nube.
- **Recomendación:** no publicar esta versión ni abrir la vista previa desde un navegador nuevo con sesión compartida hasta corregirlo.

### 4.2 Guardados lentos y rechazos reales en sesión compartida
- Guardados de la copia general: entre 0.87 y 7.97 s.
- **2 guardados fueron rechazados por tiempo agotado del servicio** (10.4, 9.09 s). Los dos se reintentaron solos y quedaron guardados; no se perdió ninguna acción.
- La copia general tarda en igualarse a la sesión entre 11.5 y 22.9 s.

### 4.3 Diferencia en una expectativa de la prueba (no es falla del producto)
La comprobación «las jugadas pendientes llegan a la sesión» figura como fallida porque esperaba una sola versión nueva y hubo dos (versión 5 → 7): las dos jugadas cargadas sin conexión se confirmaron en dos operaciones. Las 62 acciones llegaron, sin duplicados.

## 5. Estado final verificado en la nube
- **Partido de prueba:** en vivo, **62 acciones**, marcador **20–20** en el set 1.
- Puntos contados desde las acciones: 20–20. Identificadores repetidos: 0. Sets con marcador distinto al de sus puntos: 0.
- Antes de quitar la sesión de prueba, la sesión compartida y la copia general tenían las mismas 62 acciones en el mismo orden.
- Sesión compartida de prueba: quitada (sesiones activas del partido: 0; se eliminaron sus 6 registros de auditoría).
- **Demás partidos (65), equipos (69), ligas (24) y configuraciones de la cuenta:** idénticos a la copia tomada antes de las pruebas (sin diferencias). También idénticos al respaldo completo anterior a toda la auditoría.
- **Otras 11 cuentas:** sin cambios (ninguna cambió).
- **Respaldo original:** disponible en `respaldo_partido_prueba_antes_de_pruebas.json` (17 acciones, 3–2). Sus 17 acciones siguen siendo, en el mismo orden, las primeras 17 del partido actual.

## 6. Pruebas que no pudieron completarse
1. **Comprobaciones finales en pantalla del tercer dispositivo** (mismo marcador y acciones en un dispositivo nuevo): el indicador quedó en «No se pudo guardar» porque la prueba bloqueó su intento de guardar equipos (4.1). La igualdad de acciones se verificó en la nube.
2. **Verificación de la corrección 2:** no aprobada; requiere corregir 4.1 y repetir.
3. **Segundo dispositivo cargando jugadas a la vez dentro de la sesión compartida** y **sesión con otra cuenta de entrenador:** no ejecutadas; el segundo dispositivo fue solo de consulta, con la cuenta dueña.
4. **Teléfono físico:** no probado.

## 7. Tiempos de sincronización (sesión compartida, nueva ejecución)
| Caso | Confirmación en la sesión | Segundo dispositivo actualizado | Copia general igualada |
|---|---|---|---|
| una jugada | 3.1 s | 3.1 s | 11.5 s |
| tres jugadas seguidas | 5.3 s | 5.3 s | 22.9 s |
| reconexión con dos jugadas pendientes | 4.6 s | 4.6 s | 21.2 s |

Guardado individual sin sesión compartida (ejecución anterior): promedio 1,15 s, máximo 1,94 s, 8 a 14 KB por envío (antes: 7 a 40 s y 2.900 KB).
Ningún dispositivo descargó los datos de todas las cuentas (antes: 14 MB cada 8 s).

## 8. Componentes modificados en la Fase 3 (sin cambios en esta validación)
- Guardado en la nube: `cloud-sync.ts`, `cloud-sync-core.ts`, `cloud-sync-status.ts`.
- Indicador de guardado: `CloudSaveStatus.tsx`, mostrado en la barra del partido.
- Lectura de un solo partido para administradores: `use-all-app-state.ts`, pantallas del partido y de estadísticas.
- Base de datos: registro de versión por partido y tres operaciones nuevas (guardar partido, guardar configuración, leer un partido).
- No se tocaron rotaciones, reglas, estadísticas, Coach Mode, cambio de set, formaciones ni diseño móvil.

## 9. Resultados individuales
### 9.1 Sesión compartida — nueva ejecución
**Procedimiento:** dispositivo 1 carga; dispositivo 2 consulta en la vista independiente; corte de conexión con dos jugadas; reconexión; dispositivo 3 nuevo.
**Evidencia:** `evidencias_fase3/r_t3b.json`, `probe.json`, capturas `t3b_*.png`.

| Estado | Comprobación | Resultado obtenido |
|---|---|---|
| Aprobada | Antes de habilitar no existe sesión compartida del partido |  |
| Aprobada | La sesión compartida se crea a partir del partido guardado | {'ev': 55, 'ops': 0, 'scorer_id': '071c80a8-2d2c-4e40-a980-397b83b18787', 'scouting_mode': 'shared', 'version': 1} |
| Aprobada | Una jugada se confirma en la sesión compartida con nueva versión y registro de auditoría | versión 1 → 2 · operaciones auditadas 1 · confirmada a los 3.1 s |
| Aprobada | La copia general del partido queda igual que la sesión | sesión 56 · copia general 56 · a los 11.5 s |
| Aprobada | El segundo dispositivo muestra el nuevo marcador sin recargar | esperado 18-17 |
| Aprobada | Tres jugadas seguidas quedan en la sesión y en la copia general, sin diferencias | pantalla 60 · sesión 60 · copia general 60 · segundo dispositivo 19-19 |
| Aprobada | Sin conexión, dos jugadas quedan pendientes en el dispositivo y los dos indicadores lo avisan | sesión 60 · copia general 60 · pantalla 62 |
| **Fallida** | CORRECCIÓN 1 · Al volver la conexión, las jugadas pendientes llegan a la sesión | sesión 62 · pantalla 62 · versión 5 → 7 · a los 4.6 s |
| Aprobada | CORRECCIÓN 1 · Al volver la conexión, la copia general queda igual que la sesión (antes quedaba una acción atrás) | copia general 62 · sesión 62 · pantalla 62 · a los 21.2 s · envíos [('saved', 62, 4.15), ('saved', 62, 1.12), ('canceling statement due to statement timeout', 62, 9.09), ('saved', 62, 0.97)] |
| Aprobada | El segundo dispositivo recibe el marcador después del corte | esperado 20-20 · a los 4.6 s de reconectar |
| Aprobada | Sesión compartida (lo que lee el segundo dispositivo) y dispositivo que carga tienen exactamente las mismas acciones, en el mismo orden | 62 acciones · diferencias [] |
| Aprobada | La copia general tiene exactamente las mismas acciones que la sesión | diferencias [] |
| Aprobada | El segundo dispositivo, al recargar, muestra el mismo marcador | esperado 20-20 |
| **Fallida** | Escenario completo sin interrupciones | AssertionError('Locator expected to have attribute \'saved\'\nActual value: error \nCall log:\n - Expect "to_have_attribute" get_by_test_id("cloud-save-status") with timeout 60000ms\n - waiting for get_by_test_id("cloud-save-status")\n - locator resolved to <span role="status" data-pending="true" data-state="pending" class="text |

### 9.2 Guardado, recarga, reintentos y corte de conexión
**Evidencia:** `evidencias_fase3/r_t1.json`, capturas `t1_*.png`.

| Estado | Comprobación | Resultado obtenido |
|---|---|---|
| Aprobada | Al abrir, la pantalla muestra lo guardado en la nube y el indicador dice «Guardado en la nube» | pantalla 30 acciones (7, 7) · nube 30 |
| Aprobada | Abrir el partido no envía ningún guardado | guardados 0 · configuración 0 |
| Aprobada | La primera acción después de abrir llega a la nube sin cargar otra | pantalla 31 · nube 31 · confirmada a los 2.24 s |
| Aprobada | El guardado envía solo el partido activo, no la cuenta entera | tamaño de cada envío: [8.6] KB (antes: 2.900 KB) |
| Aprobada | Cinco acciones consecutivas sin esperar quedan todas guardadas | pantalla 37 · nube 37 · 4 envíos · todo confirmado a los 6.07 s |
| Aprobada | Ningún guardado fue rechazado ni quedó en conflicto | [] |
| Aprobada | Al recargar se recupera el mismo marcador, acciones, saque y rotación | antes 37 (10, 10) · después 37 (10, 10) |
| Aprobada | El marcador visible tras recargar coincide | 10-10 |
| Aprobada | Un dispositivo nuevo recupera el partido tal como quedó | 37 acciones (10, 10) |
| Aprobada | Una acción cargada justo antes de cerrar la pestaña no se pierde: queda en el dispositivo y se envía al volver a abrir | al cerrar: nube 37 / pantalla 39 · al reabrir: nube 39 · envíos [('saved', 1.13)] |
| Aprobada | Si el servicio rechaza el guardado, la pantalla avisa que no se pudo guardar | indicador: «No se pudo guardar · reintentando» · nube 39 / pantalla 40 |
| Aprobada | Tras dos rechazos seguidos, el guardado se reintenta solo y la acción queda en la nube | intentos [(500, 'RECHAZO SIMULADO'), (500, 'RECHAZO SIMULADO'), (200, 'saved')] · confirmada a los 8.9 s |
| Aprobada | Si la nube guardó pero la respuesta se perdió, el reintento usa el mismo identificador y no se aplica dos veces | envíos ['RESPUESTA PERDIDA (aplicado en la nube: saved)', 'duplicate'] · versión 11 → 12 · identificadores distintos: 1 |
| Aprobada | Sin conexión, tres acciones quedan en el dispositivo y la pantalla avisa «sin guardar» | indicador: «Sin conexión · sin guardar» · nube 41 / pantalla 45 |
| Aprobada | Al volver la conexión, las tres acciones se envían solas | nube 45 · pantalla 45 · recuperadas a los 1.6 s · envíos 1 |
| Aprobada | No hay acciones duplicadas en la nube | identificadores repetidos: 0 |
| Aprobada | El marcador guardado coincide con los puntos registrados | sets [{'finished': False, 'number': 1, 'scoreA': 13, 'scoreB': 13}] · puntos contados {(1, 'A'): 13, (1, 'B'): 13} |
| Aprobada | Cada guardado se confirma en menos de 3 segundos | 8 guardados · promedio 1.15 s · máximo 1.94 s (antes: 7 a 40 s) |
| Aprobada | La pantalla del partido no descarga los datos de todas las cuentas | lecturas de todas las cuentas: 0 (antes: 14.000 KB cada 8 s) · lecturas de la cuenta propia: [2937.5, 2938.8, 2938.8, 2938.8] KB · lecturas de configuración: [] KB |
| Aprobada | No se usó el método anterior de enviar la cuenta entera | 0 |
| Aprobada | Los demás partidos, equipos, ligas y configuraciones de la cuenta siguen idénticos | [] |

### 9.3 Dos dispositivos con la misma cuenta
**Evidencia:** `evidencias_fase3/r_t2.json`, capturas `t2_*.png`.

| Estado | Comprobación | Resultado obtenido |
|---|---|---|
| Aprobada | Los dos dispositivos abren el mismo partido con el mismo marcador | A 45 (13, 13) · B 45 (13, 13) |
| Aprobada | El dispositivo A carga una jugada y queda guardada | nube 46 acciones · versión 14 |
| Aprobada | El dispositivo B, que no tenía esa jugada, NO pisa lo guardado por A: la nube conserva la versión de A | nube 46 acciones (igual que A) · respuesta: ['conflict'] |
| Aprobada | El dispositivo B avisa el conflicto y conserva su jugada en pantalla (no desaparece) | indicador: «Conflicto con otro dispositivo» · B conserva 46 acciones |
| Aprobada | La ventana de conflicto informa cuántas acciones hay en cada versión | Dos versiones del mismo partido Otro dispositivo guardó este partido con 46 acciones. En este dispositivo hay 46. No se pisó ninguna de las dos: elegí cuál conservar. Usar la versión de la nube (46 acciones) Conservar la de este d |
| Aprobada | Al elegir «Usar la versión de la nube», B queda igual que A | B 46 (14, 13) · A 46 (14, 13) |
| Aprobada | B carga una jugada nueva sobre la versión actual y se guarda | nube 47 |
| Aprobada | A, ahora desactualizado, tampoco pisa la nube | nube 47 · respuesta ['conflict'] |
| Aprobada | Al elegir «Conservar la de este dispositivo», la versión de A queda en la nube | nube 47 · A 47 |
| Aprobada | B recarga y recibe la versión vigente, con el marcador actualizado | B 47 (14, 14) |
| Aprobada | Dos jugadas cargadas al mismo tiempo: se guarda exactamente una y la otra queda avisada como conflicto | A: conflict · B: saved · versión 16 → 17 · respuestas [('D1', 'conflict'), ('D2', 'saved')] |
| Aprobada | La nube contiene la jugada del dispositivo que guardó primero, completa | nube 48 acciones |
| Aprobada | La jugada del otro dispositivo no se perdió: sigue en su pantalla hasta que se resuelva | conservada en el dispositivo |
| Aprobada | Sin acciones duplicadas y con el marcador igual a los puntos registrados | repetidas 0 · sets [{'finished': False, 'number': 1, 'scoreA': 15, 'scoreB': 14}] · puntos {(1, 'A'): 15, (1, 'B'): 14} |
| Aprobada | Los demás partidos, equipos, ligas y configuraciones siguen idénticos | [] |

