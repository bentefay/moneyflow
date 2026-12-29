import { z } from "zod";

/**
 * Base64-encoded encrypted data blob
 */
export const encryptedDataSchema = z
    .string()
    .min(1, "Encrypted data cannot be empty")
    .max(10 * 1024 * 1024, "Encrypted data is too large")
    .refine(
        (val) => {
            try {
                atob(val);
                return true;
            } catch {
                return false;
            }
        },
        { message: "Must be valid base64" }
    );

/**
 * Base64 Loro version vector
 * Loro's version vector serialized to JSON for server-side filtering
 */
export const versionVectorSchema = z
    .string()
    .min(1, "Version vector required")
    .max(1024 * 1024, "Version vector is too large");

export const vaultOpInput = z.object({
    id: z.string().uuid(),
    encryptedData: encryptedDataSchema,
    versionVector: versionVectorSchema
});
