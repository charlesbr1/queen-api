import Foundation
import Vision
let r = VNDetectFaceRectanglesRequest()
try VNImageRequestHandler(url: URL(fileURLWithPath: CommandLine.arguments[1])).perform([r])
let boxes = (r.results ?? []).map { o in ["x":o.boundingBox.minX,"y":1-o.boundingBox.maxY,"width":o.boundingBox.width,"height":o.boundingBox.height,"confidence":Double(o.confidence)] }
let d = try JSONSerialization.data(withJSONObject: boxes, options: [.prettyPrinted,.sortedKeys])
try d.write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
