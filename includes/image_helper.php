<?php
/**
 * The extension to save an upload under, read from the file's own bytes, or
 * null when those bytes are not one of the four types this site takes.
 *
 * getimagesize() parses the image header, so a PHP script renamed to photo.png
 * returns false here. The browser sends $file['type'] and the original name,
 * and a client can put anything it likes in either, so neither one decides
 * what a saved file is called.
 */
function imageExtensionFromPath(string $path): ?string {
    if ($path === '' || !is_file($path)) return null;
    $info = @getimagesize($path);
    if ($info === false) return null;
    $byType = [
        IMAGETYPE_JPEG => 'jpg',
        IMAGETYPE_PNG  => 'png',
        IMAGETYPE_WEBP => 'webp',
        IMAGETYPE_GIF  => 'gif',
    ];
    return $byType[$info[2]] ?? null;
}

function handleServiceImage(array $file, string $urlInput, ?string $currentImage = null): array {
    $uploadDir = __DIR__ . '/../uploads/services/';
    $maxSize   = 5 * 1024 * 1024; // 5MB

    // File upload
    if (!empty($file['name']) && $file['error'] === UPLOAD_ERR_OK) {

        // Measure the file on disk: $file['size'] is another number the client
        // sends, so it is a fast rejection at best and never the real limit.
        $tmpPath = $file['tmp_name'] ?? '';
        if ($tmpPath === '' || !is_file($tmpPath)) {
            return ['success' => false, 'message' => 'No uploaded file was received.'];
        }
        if (filesize($tmpPath) > $maxSize) {
            return ['success' => false, 'message' => 'Image too large. Max size is 5MB.'];
        }

        // A real image named shell.php is saved as a .jpg, and a PHP script
        // named photo.png never gets a name in the upload folder at all.
        $ext = imageExtensionFromPath($tmpPath);
        if ($ext === null) {
            return ['success' => false, 'message' => 'Invalid image type. Use JPG, PNG, WebP, or GIF.'];
        }

        $filename = 'service_' . time() . '_' . bin2hex(random_bytes(4)) . '.' . $ext;
        $destPath = $uploadDir . $filename;

        if (!move_uploaded_file($file['tmp_name'], $destPath)) {
            return ['success' => false, 'message' => 'Failed to save uploaded image. Check folder permissions.'];
        }

        // Delete old uploaded image if exists
        if ($currentImage && strpos($currentImage, 'uploads/') !== false) {
            $oldPath = __DIR__ . '/../' . $currentImage;
            if (file_exists($oldPath)) @unlink($oldPath);
        }

        return [
            'success'    => true,
            'image'      => 'uploads/services/' . $filename,
            'image_type' => 'upload'
        ];
    }

    // URL input
    $url = trim($urlInput);
    if (!empty($url)) {
        if (!filter_var($url, FILTER_VALIDATE_URL)) {
            return ['success' => false, 'message' => 'Invalid image URL.'];
        }
        return [
            'success'    => true,
            'image'      => $url,
            'image_type' => 'url'
        ];
    }

    // No new image provided, so keep the existing one
    return [
        'success'    => true,
        'image'      => $currentImage ?? null,
        'image_type' => null 
    ];
}

function getServiceImageSrc(?string $image, ?string $imageType): string {
    if (empty($image)) return '';
    if ($imageType === 'upload') {
        return SITE_URL . '/' . $image;
    }
    return $image; // URL type
}
