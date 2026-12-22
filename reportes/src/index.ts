import amqp from "amqplib";
import { contarPrimos } from "./calculo";

const url = process.env.RABBITMQ_URL ?? "amqp://localhost";
const cola = "reportes.solicitudes";
const pid = process.pid;

async function iniciar() {
    const conexion = await amqp.connect(url);
    conexion.on("error", error => console.error("RabbitMQ:", error.message));
    conexion.on("close", () => process.exit(1));
    const canal = await conexion.createChannel();
    await canal.assertExchange("pedidos", "topic", { durable: true });
    await canal.assertQueue(cola, { durable: true });
    await canal.bindQueue(cola, "pedidos", "reporte.solicitado");
    await canal.prefetch(1);

    await canal.consume(cola, mensaje => {
        if (!mensaje) return;
        let solicitud;
        try {
            solicitud = JSON.parse(mensaje.content.toString());
            if (solicitud.tipo !== "ReporteSolicitado" || !solicitud.id ||
                !Number.isInteger(solicitud.n) || solicitud.n < 1 || solicitud.n > 50_000_000 ||
                !Number.isFinite(Date.parse(solicitud.solicitadoEn))) {
                throw new Error("Solicitud de reporte inválida");
            }
        } catch (error) {
            console.error("Mensaje descartado", error);
            canal.reject(mensaje, false);
            return;
        }

        const { id, n, solicitadoEn } = solicitud;
        console.log(`pid: ${pid} calcula id: ${id} n: ${n} reentregado: ${mensaje.fields.redelivered}`);
        const inicio = performance.now();
        const primos = contarPrimos(n);
        const calculoMs = Math.round(performance.now() - inicio);
        const esperaTotalMs = Date.now() - Date.parse(solicitadoEn);
        console.log(`pid: ${pid} listo id: ${id} primos: ${primos} calculoMs: ${calculoMs} esperaTotalMs: ${esperaTotalMs}`);
        canal.ack(mensaje);
    }, { noAck: false });
    console.log(`pid: ${pid} escucha ${cola}`);
}

iniciar().catch(error => {
    console.error("No se pudo iniciar Reportes", error.message);
    process.exit(1);
});
