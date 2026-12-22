import { Buffer } from "buffer";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { ModuleType, type ModuleInterface } from "@creit.tech/stellar-wallets-kit/types";
import { config } from "@/lib/config";
import { getE2EBridge } from "@/lib/e2e";

/** Fixed seed so the public key is stable across machines and CI runs. */
const MOCK_KEYPAIR = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 11));

export const MOCK_WALLET_ID = "nema-mock-wallet";
export const MOCK_WALLET_ADDRESS = MOCK_KEYPAIR.publicKey();
export const MOCK_WALLET_SECRET = MOCK_KEYPAIR.secret();

/**
 * Stellar Wallets Kit module that signs with a deterministic test key.
 * Network / reject behaviour is controlled via `window.__NEMA_E2E__.wallet`.
 */
export class MockWalletModule implements ModuleInterface {
  moduleType = ModuleType.HOT_WALLET;
  productId = MOCK_WALLET_ID;
  productName = "Nema Mock Wallet";
  productUrl = "https://example.test/nema-mock-wallet";
  productIcon = "";

  async isAvailable() {
    return true;
  }

  async getAddress() {
    return { address: MOCK_WALLET_ADDRESS };
  }

  async getNetwork() {
    const bridge = getE2EBridge()?.wallet;
    return {
      network: bridge?.network ?? "TESTNET",
      networkPassphrase: bridge?.networkPassphrase ?? config.networkPassphrase,
    };
  }

  async signTransaction(
    xdr: string,
    opts?: { networkPassphrase?: string; address?: string },
  ): Promise<{ signedTxXdr: string; signerAddress: string }> {
    if (getE2EBridge()?.wallet.rejectSignature) {
      throw new Error("User declined access");
    }
    const networkPassphrase = opts?.networkPassphrase ?? config.networkPassphrase;
    const transaction = TransactionBuilder.fromXDR(xdr, networkPassphrase);
    transaction.sign(MOCK_KEYPAIR);
    return { signedTxXdr: transaction.toXDR(), signerAddress: MOCK_WALLET_ADDRESS };
  }

  async signAuthEntry(): Promise<{ signedAuthEntry: string; signerAddress?: string }> {
    throw new Error("signAuthEntry is not supported by the mock wallet.");
  }

  async signMessage(): Promise<{ signedMessage: string; signerAddress?: string }> {
    throw new Error("signMessage is not supported by the mock wallet.");
  }
}
