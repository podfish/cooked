export const CANVAS = Object.freeze({ width: 1920, height: 1080 })

export const CAMERA_SOURCE = Object.freeze({ width: 1280, height: 720 })

export const CAMERA_FRAME = Object.freeze({ x: 1400, y: 40, width: 480, height: 270 })

export const CAMERA_SCALE = Object.freeze({
    x: CAMERA_FRAME.width / CAMERA_SOURCE.width,
    y: CAMERA_FRAME.height / CAMERA_SOURCE.height,
})

export const CAMERA_FULL_SCALE = Object.freeze({
    x: CANVAS.width / CAMERA_SOURCE.width,
    y: CANVAS.height / CAMERA_SOURCE.height,
})

export function cameraFramePercent() {
    return {
        left: (CAMERA_FRAME.x / CANVAS.width) * 100 + '%',
        top: (CAMERA_FRAME.y / CANVAS.height) * 100 + '%',
        width: (CAMERA_FRAME.width / CANVAS.width) * 100 + '%',
        height: (CAMERA_FRAME.height / CANVAS.height) * 100 + '%',
    }
}
