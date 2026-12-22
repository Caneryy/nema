import { Asset } from "@stellar/stellar-sdk";
import { config } from "./config";

export const usdt0 = new Asset(config.assets.usdt0.code, config.assets.usdt0.issuer);
export const nusdt0 = new Asset(config.assets.nusdt0.code, config.assets.nusdt0.issuer);
