import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const keyOf = (secret: string): Buffer =>
  createHash("sha256").update(`sonar-scrobble\0${secret}`).digest();

export const encryptSecret = (secret: string, plaintext: string): string => {
  const key = keyOf(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map((part) => part.toString("base64")).join(":");
};

export const decryptSecret = (secret: string, payload: string): string | null => {
  try {
    const [ivPart, tagPart, dataPart] = payload.split(":");
    if (ivPart === undefined || tagPart === undefined || dataPart === undefined) return null;
    const decipher = createDecipheriv("aes-256-gcm", keyOf(secret), Buffer.from(ivPart, "base64"));
    decipher.setAuthTag(Buffer.from(tagPart, "base64"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataPart, "base64")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
};
