import path from "node:path";
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";

const GRPC_PORT = Number(process.env.GRPC_PORT ?? 50051);

const definicion = protoLoader.loadSync(path.join(__dirname, "../proto/inventario.proto"), {
  keepCase: true,
  defaults: true,
});
const paquete = grpc.loadPackageDefinition(definicion) as any;

interface SolicitudStock {
  sku: string;
}

interface Stock {
  sku: string;
  disponible: number;
}

const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function iniciarGrpc(stock: Map<string, number>, retardoMs: number) {
  async function consultarStock(
    call: grpc.ServerUnaryCall<SolicitudStock, Stock>,
    callback: grpc.sendUnaryData<Stock>,
  ) {
    if (retardoMs > 0) await esperar(retardoMs);
    const sku = call.request.sku;
    const disponible = stock.get(sku);
    if (disponible === undefined) {
      callback({ code: grpc.status.NOT_FOUND, details: "sku no encontrado " + sku });
      return;
    }
    callback(null, { sku, disponible });
  }

  type SolicitudReserva = { sku: string; cantidad: number };
  type Reserva = { sku: string; reservado: number; restante: number };

  async function reservar(
    call: grpc.ServerUnaryCall<SolicitudReserva, Reserva>,
    callback: grpc.sendUnaryData<Reserva>,
  ) {
    if (retardoMs > 0) await esperar(retardoMs);
    const { sku, cantidad } = call.request;
    if (!Number.isInteger(cantidad) || cantidad <= 0) {
      callback({ code: grpc.status.INVALID_ARGUMENT, details: "cantidad debe ser un entero positivo" });
      return;
    }
    const disponible = stock.get(sku);
    if (disponible === undefined) {
      callback({ code: grpc.status.NOT_FOUND, details: "sku no encontrado " + sku });
      return;
    }
    if (cantidad > disponible) {
      callback({ code: grpc.status.FAILED_PRECONDITION, details: "stock insuficiente, disponible: " + disponible });
      return;
    }
    const restante = disponible - cantidad;
    stock.set(sku, restante);
    callback(null, { sku, reservado: cantidad, restante });
  }

  const servidor = new grpc.Server();
  servidor.addService(paquete.inventario.Inventario.service, {
    Reservar: reservar,
    ConsultarStock: consultarStock,
  });
  servidor.bindAsync(`0.0.0.0:${GRPC_PORT}`, grpc.ServerCredentials.createInsecure(), (err) => {
    if (err) throw err;
    console.log("gRPC de inventario escuchando en el puerto: " + GRPC_PORT);
  });
}
