import Foundation
import Vision
import ImageIO

let input = URL(fileURLWithPath: CommandLine.arguments[1])
let output = URL(fileURLWithPath: CommandLine.arguments[2])
let source = CGImageSourceCreateWithURL(input as CFURL, nil)!
let image = CGImageSourceCreateImageAtIndex(source, 0, nil)!
let width = Double(image.width), height = Double(image.height)
let request = VNDetectFaceLandmarksRequest()
try VNImageRequestHandler(cgImage: image).perform([request])
guard let faces = request.results, faces.count == 1, let landmarks = faces[0].landmarks else {
    throw NSError(domain: "QueenLandmarks", code: 1,
                  userInfo: [NSLocalizedDescriptionKey: "Expected one face with landmarks"])
}
let box = faces[0].boundingBox
func points(_ region: VNFaceLandmarkRegion2D?) -> [[Double]] {
    guard let region else { return [] }
    return region.normalizedPoints.map { point in
        [Double(box.minX + point.x * box.width) * width,
         (1 - Double(box.minY + point.y * box.height)) * height]
    }
}
let result: [String: Any] = [
    "imageSize": [image.width, image.height],
    "confidence": Double(faces[0].confidence),
    "regions": [
        "faceContour": points(landmarks.faceContour),
        "leftEye": points(landmarks.leftEye),
        "rightEye": points(landmarks.rightEye),
        "leftPupil": points(landmarks.leftPupil),
        "rightPupil": points(landmarks.rightPupil),
        "leftEyebrow": points(landmarks.leftEyebrow),
        "rightEyebrow": points(landmarks.rightEyebrow),
        "nose": points(landmarks.nose),
        "noseCrest": points(landmarks.noseCrest),
        "outerLips": points(landmarks.outerLips),
        "innerLips": points(landmarks.innerLips),
        "medianLine": points(landmarks.medianLine)
    ]
]
try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys])
    .write(to: output)
