import { rpc, supabase } from "./supabase";

const BUCKET = "receipts";
const MAX_SIDE = 1800;

/** Shrinks big phone photos to a sensible JPEG before upload. Falls back to the original file if the browser can't decode it (e.g. HEIC outside Safari). */
export async function shrink(file: File, maxSide = MAX_SIDE): Promise<Blob> {
  if (!file.type.startsWith("image/") || file.size < 700_000) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.82));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

export function validateReceipt(file: File): string | null {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type)) return "Receipts must be a photo (JPG, PNG, WebP or HEIC).";
  if (file.size > 25 * 1024 * 1024) return "That photo is too large (over 25 MB).";
  return null;
}

/** Uploads a receipt photo for an expense and attaches it. Replaces (and deletes) any previous receipt. */
export async function uploadReceipt(tripId: string, expenseId: string, file: File, previousPath?: string | null) {
  const body = await shrink(file);
  const type = body.type || file.type;
  const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : /hei[cf]/.test(type) ? "heic" : "jpg";
  if (body.size > 8 * 1024 * 1024) throw new Error("That photo is still over 8 MB after shrinking. Try a smaller one.");
  const path = `${tripId}/${expenseId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType: type, upsert: false });
  if (error) {
    if (/bucket not found|not found/i.test(error.message)) throw new Error("Receipt photos aren't switched on yet. The site owner needs to run the latest database update.");
    throw new Error(error.message);
  }
  await rpc("set_expense_receipt", { p_expense: expenseId, p_path: path });
  if (previousPath && previousPath !== path) await supabase.storage.from(BUCKET).remove([previousPath]);
  return path;
}

export async function removeReceipt(expenseId: string, path: string) {
  await rpc("set_expense_receipt", { p_expense: expenseId, p_path: null });
  await supabase.storage.from(BUCKET).remove([path]);
}

/** Receipts are private: get a short-lived link that only works for trip members. */
export async function receiptUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60 * 30);
  if (error || !data) throw new Error(error?.message ?? "Couldn't open the receipt.");
  return data.signedUrl;
}
