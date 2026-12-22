import amqp from "amqplib";

const url = process.env.RABBITMQ_URL ?? "amqp://localhost";
const cola = "notificaciones.pedidos";
const retardo = Number(process.env.RETARDO_MS ?? 2000);

async function iniciar() {
    const conexion = await amqp.connect(url);
    const canal = await conexion.createChannel();
    await canal.assertExchange("pedidos", "topic", { durable: true });
    await canal.assertQueue(cola, { durable: true });
    await canal.bindQueue(cola, "pedidos", "pedido.creado");
    await canal.prefetch(1);
    await canal.consume(cola, async mensaje => {
        if (!mensaje) return;
        const pedido = JSON.parse(mensaje.content.toString());
        await new Promise(resolve => setTimeout(resolve, retardo));
        console.log("notificado", pedido.id);
        canal.ack(mensaje);
    }, { noAck: false });
}

iniciar().catch(error => {
    console.error("No se pudo iniciar Notificaciones", error.message);
    process.exit(1);
});
