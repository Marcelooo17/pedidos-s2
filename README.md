# Reportes por RabbitMQ

## Inicio local

Requisitos: Node.js 22 o posterior y Docker Desktop con Compose. Desde la raíz, en PowerShell:

```powershell
foreach ($s in "inventario","pedidos","notificaciones","reportes") {
    npm.cmd --prefix $s ci
    npm.cmd --prefix $s run build
}
docker compose -p grpc-pedidos up -d rabbitmq
```

Espera a que RabbitMQ esté listo en http://localhost:15672 y abre una terminal por servicio desde la raíz:

```powershell
node inventario/dist/index.js
node pedidos/dist/index.js
node reportes/dist/index.js
```

Para las notificaciones de pedidos, se puede iniciar también `node notificaciones/dist/index.js`.
Importa `Reportes.postman_collection.json` en Postman y ajusta la variable n si cambia el equipo. Con n = 193000 el resultado es 17415 primos. Envía siempre n en los reportes. La ruta con worker requiere ejecutar primero el build de Pedidos.

## Prueba automática local

Con los servicios Node detenidos, los puertos 3000, 3001 y 50051 libres, Docker activo y la cola reportes.solicitudes vacía, ejecuta:

```powershell
node experimentos.cjs
```

La prueba usa el proyecto local grpc-pedidos de Compose y la cuenta local predeterminada de RabbitMQ. Inicia Inventario y Pedidos, calibra n, interrumpe un consumidor durante el cálculo, compara uno y dos procesos, detiene RabbitMQ y vuelve a iniciarlo. Evita ejecutarla si otras aplicaciones están usando el mismo broker. No elimina el contenedor. El archivo evidencias/<marca de tiempo>/datos.json guarda las respuestas de HTTP, los registros de los procesos y las estadísticas de la API de gestión. El cliente de este script es Node.js. Para obtener las capturas de Postman y del panel, repite los pasos manuales.

## Prueba manual

1. Compara GET /reporte/worker?n=193000 y POST /reportes?n=193000 en Postman. Espera el primer listo.
2. Detén Reportes, envía tres POST y revisa Queues and Streams → reportes.solicitudes. Captura Ready 3. Inicia Reportes y presiona Ctrl+C después de calcula y antes de listo. Captura la cola y vuelve a iniciar Reportes. Comprueba los tres identificadores y reentregado.
3. Envía cuatro solicitudes seguidas. Cuando terminen, añade otra terminal con el mismo comando de Reportes y repite. Compara los tiempos en orden de envío, identificando cada solicitud por su id.
4. Detén ambos consumidores, deja dos reportes en cola y ejecuta `docker compose -p grpc-pedidos stop rabbitmq`. Prueba el reporte y el pedido de la colección. Conserva la consola de Pedidos.
5. Ejecuta `docker compose -p grpc-pedidos start rabbitmq`. Revisa los mensajes pendientes en el panel antes de iniciar consumidores. Reinicia Pedidos e inicia Reportes. Compara los dos identificadores con los originales.

La respuesta 202 confirma la publicación, no el resultado. El ack posterior al cálculo permite reentregas, así que un consumidor con efectos externos tendría que deduplicar por id. Los pedidos de esta práctica residen en memoria.
