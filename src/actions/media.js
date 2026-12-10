"use server";

import cloudinary, { getCloudinaryFolder, destroyCloudinaryImage } from "@/lib/cloudinary";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB limit
const ALLOWED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

export async function uploadMedia(formData) {
  try {
    const session = await import('./auth').then(m => m.verifyAdminSession());
    if (!session) return { success: false, error: "Unauthorized. Admin session required." };

    const file = formData.get("file");
    const folder = formData.get("folder") || "media";
    if (!file || typeof file === "string") {
      return { success: false, error: "No file provided" };
    }

    if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
      return {
        success: false,
        error: "Unsupported file format. Only JPEG, PNG, WebP, GIF, and AVIF images are allowed.",
      };
    }

    if (typeof file.size === "number" && (file.size <= 0 || file.size > MAX_UPLOAD_BYTES)) {
      return {
        success: false,
        error: "Image size must be between 1 byte and 10 MB.",
      };
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.length > MAX_UPLOAD_BYTES) {
      return { success: false, error: "Image exceeds 10 MB maximum upload limit." };
    }
    
    // Convert to base64 Data URI for Cloudinary
    const base64Str = buffer.toString('base64');
    const dataUri = `data:${file.type};base64,${base64Str}`;

    const cloudinaryFolder = getCloudinaryFolder(folder);

    const uploadResponse = await cloudinary.uploader.upload(dataUri, {
      folder: cloudinaryFolder,
      resource_type: "image",
    });

    return { success: true, url: uploadResponse.secure_url };
  } catch (error) {
    console.error("Failed to upload media to Cloudinary:", error);
    return { success: false, error: "Upload failed" };
  }
}

export async function deleteMediaFiles(urls) {
  const session = await import('./auth').then(m => m.verifyAdminSession());
  if (!session) return { success: false, error: "Unauthorized" };

  if (!urls || urls.length === 0) return { success: true };
  
  try {
    for (const url of urls) {
      if (!url || typeof url !== 'string') continue;
      
      if (url.includes('res.cloudinary.com')) {
        await destroyCloudinaryImage(url);
      }
    }
    return { success: true };
  } catch (error) {
    console.error("Batch delete failed:", error);
    return { success: false, error: "Failed to delete files" };
  }
}
