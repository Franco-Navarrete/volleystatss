# Informe — Fase 3: corrección de la falla en el arranque del guardado
**Partido de prueba:** Club Banco Nación Primera vs. Club Unión Eléctrica · **Fecha:** 19/12/2026 (UTC)

## 1. Conclusión
**La falla grave quedó corregida y verificada en una ejecución nueva.** Se reprodujo el escenario del navegador nuevo cuatro veces (vista de entrenador y pantalla de carga, con y sin sesión compartida) y en ninguna la app intentó guardar equipos, ligas ni configuración. Antes de la corrección, el mismo recorrido generaba 15 intentos.

Queda una observación que no pertenece a esta falla: el servicio rechazó por tiempo tres guardados del partido (8,5 a 9,9 s cada uno). Los tres se reintentaron solos y quedaron guardados, sin pérdida ni duplicación.

## 2. Qué se cambió (solo el arranque del guardado)
- Hasta que termina la lectura inicial de la nube no se habilita ningún guardado de equipos, ligas ni listas.
- Lo que la app completa sola durante la carga ya no cuenta como modificación del usuario ni vuelve "más nueva" a la copia del dispositivo.
- Al terminar la lectura mandan los datos de la nube. Sobre ellos solo se aplica lo que realmente cambió en el dispositivo durante la carga, campo por campo.
- Un campo vacío o ausente nunca reemplaza un valor existente.
- Las jugadas cargadas durante la carga siguen en la cola de pendientes, igual que antes.
- No se tocaron reglas deportivas, estadísticas, rotaciones, Coach Mode, diseño ni datos de equipos, ligas, categorías o clubes.

## 3. Resultados
| Prueba | Aprobadas | Total |
|---|---|---|
| Navegador nuevo · vista de entrenador, sin sesión compartida | 3 | 3 |
| Navegador nuevo · pantalla de carga, sin sesión compartida | 4 | 4 |
| Navegador nuevo · vista de entrenador, con sesión compartida | 3 | 3 |
| Navegador nuevo · pantalla de carga, con sesión compartida (escenario de la falla) | 4 | 4 |
| Sesión compartida, desconexión y reconexión | 17 | 18 |
| Protección de otros datos y tráfico | 5 | 5 |
| **Total en pantalla** | **36** | **37** |
| Pruebas internas de reglas (4 nuevas para esta corrección) | 81 | 81 |

El detalle de cada comprobación está en `evidencias_fase3_correccion/resultados_individuales.txt`.

### 3.1 Navegador nuevo (las cuatro variantes)
- Los dos equipos conservan liga, categoría, club, género y propietario: **aprobada** en las cuatro.
- Las 24 ligas conservan su configuración estadística («Centro Voley» entrenador, «Femenino» liga, etc.): **aprobada** en las cuatro.
- Ningún guardado prematuro: **aprobada** en las cuatro. 0 intentos y 0 lecturas previas a un guardado, observando 15 s después de terminar la carga.
- En toda la prueba: 0 intentos de guardar configuración (antes 15).

### 3.2 Sincronización y desconexión
- Una jugada: confirmada en la sesión a los 0,7 s; segundo dispositivo actualizado sin recargar; copia general igual a los 7,7 s.
- Tres jugadas seguidas: sesión a los 7,7 s; copia general igual a los 43,9 s (incluye los tres rechazos del servicio y sus reintentos).
- Sin conexión: dos jugadas quedaron pendientes y los dos indicadores lo avisaron.
- Reconexión: sesión y segundo dispositivo al día en 1,0 s; copia general igual a los 8,9 s.
- Sesión, copia general y dispositivo que carga: exactamente las mismas 70 acciones en el mismo orden.
- Tercer dispositivo nuevo: mismas 70 acciones y 23–23.
- Acciones duplicadas: 0. Acciones perdidas: 0. El marcador coincide con los puntos registrados (23 y 23).

### 3.3 Comprobación fallida
- «Ningún guardado quedó rechazado o en conflicto sin resolver»: **fallida tal como estaba escrita**. Hubo tres rechazos reales del servicio por tiempo (8,6 s, 9,9 s y 8,5 s) y un conflicto de versión del dispositivo nuevo. Los cuatro se resolvieron solos en el reintento siguiente y el indicador terminó en «guardado».
- Tiempos de los guardados aceptados: 1,0 a 5,6 s (promedio 2,9 s).

## 4. Protección de datos
- Estado final del partido: en vivo, 70 acciones, 23–23, sin acciones repetidas.
- Los otros 65 partidos, los 69 equipos, las 24 ligas y las configuraciones de la cuenta: idénticos a la copia tomada antes de la corrección y a la copia previa original.
- Las otras 11 cuentas: sin cambios (misma huella antes y después).
- La prueba no tuvo que bloquear ningún envío.
- La sesión compartida de prueba se quitó al terminar (con sus 6 operaciones registradas).
- El respaldo original del partido sigue disponible: `respaldo_partido_prueba_antes_de_pruebas.json`.

## 5. No ejecutado
- Una modificación real de equipos o ligas hecha por el usuario durante los segundos de carga: probarla en pantalla exige cambiar datos globales de la cuenta, que no está autorizado. Quedó cubierta solo por las pruebas internas.
- Dos dispositivos cargando jugadas a la vez dentro de una sesión compartida.
- Sesión compartida con una segunda cuenta.
- Teléfono físico.

## 6. Observación abierta (fuera del alcance autorizado)
Los rechazos por tiempo del servicio siguen apareciendo en sesión compartida. No pierden datos, pero demoran la copia general. La causa no está comprobada; la hipótesis del informe anterior sigue vigente.
