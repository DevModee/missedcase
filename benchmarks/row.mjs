import { parentPort, workerData } from "node:worker_threads";
import { measure } from "./driver.mjs";

parentPort.postMessage(measure(...workerData));
