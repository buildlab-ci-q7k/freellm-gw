import { type IRouter, Router } from "express";
import audioRouter from "./audio.js";
import chatRouter from "./chat.js";
import imagesRouter from "./images.js";
import modelsRouter from "./models.js";
import statusRouter from "./status.js";
import tokensRouter from "./tokens.js";

const v1Router: IRouter = Router();

v1Router.use("/audio", audioRouter);
v1Router.use("/chat", chatRouter);
v1Router.use("/images", imagesRouter);
v1Router.use("/models", modelsRouter);
v1Router.use("/status", statusRouter);
v1Router.use("/tokens", tokensRouter);

export default v1Router;
