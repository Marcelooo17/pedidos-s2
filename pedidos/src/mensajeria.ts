import amqp, { ConfirmChannel } from "amqplib";

const url = process.env.RABBITMQ_URL ?? "amqp://localhost";
export const EXCHANGE = "pedidos";
let canal: ConfirmChannel | undefined;

export async function conectar() {
    const conexion = await amqp.connect(url);
    conexion.on("error", error => console.error("RabbitMQ:", error.message));
    conexion.on("close", () => {
        canal = undefined;
        console.error("RabbitMQ conexión cerrada");
    });

    const nuevo = await conexion.createConfirmChannel();
    nuevo.on("error", error => console.error("Error de canal:", error.message));
    nuevo.on("close", () => { canal = undefined; });
    await nuevo.assertExchange(EXCHANGE, "topic", { durable: true });
    // La primera solicitud también tiene destino si Reportes aún no ha arrancado.
    await nuevo.assertQueue("reportes.solicitudes", { durable: true });
    await nuevo.bindQueue("reportes.solicitudes", EXCHANGE, "reporte.solicitado");
    canal = nuevo;
    console.log("RabbitMQ conectado");
}

export async function publicar(clave: string, evento: object): Promise<boolean> {
    const actual = canal;
    if (!actual) return false;
    try {
        return await new Promise<boolean>((resolve, reject) => {
            const limite = setTimeout(() => resolve(false), 5000);
            try {
                actual.publish(EXCHANGE, clave, Buffer.from(JSON.stringify(evento)), {
                    persistent: true, contentType: "application/json"
                }, error => {
                    clearTimeout(limite);
                    resolve(!error);
                });
            } catch (error) {
                clearTimeout(limite);
                reject(error);
            }
        });
    } catch (error) {
        console.error("No se pudo publicar", error);
        return false;
    }
}
