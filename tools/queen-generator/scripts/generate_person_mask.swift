#!/usr/bin/env swift

import AppKit
import CoreImage
import CoreVideo
import Foundation
import Vision

guard CommandLine.arguments.count == 3 else {
    FileHandle.standardError.write(
        Data("usage: generate_person_mask.swift INPUT_IMAGE OUTPUT_PNG\n".utf8)
    )
    exit(2)
}

let inputURL = URL(fileURLWithPath: CommandLine.arguments[1]).standardizedFileURL
let outputURL = URL(fileURLWithPath: CommandLine.arguments[2]).standardizedFileURL

guard FileManager.default.fileExists(atPath: inputURL.path) else {
    FileHandle.standardError.write(Data("input does not exist: \(inputURL.path)\n".utf8))
    exit(2)
}

let request = VNGeneratePersonSegmentationRequest()
request.qualityLevel = .accurate
request.outputPixelFormat = kCVPixelFormatType_OneComponent8

let handler = VNImageRequestHandler(url: inputURL, options: [:])
do {
    try handler.perform([request])
} catch {
    FileHandle.standardError.write(Data("Vision segmentation failed: \(error)\n".utf8))
    exit(1)
}

guard let observation = request.results?.first else {
    FileHandle.standardError.write(Data("Vision returned no person mask\n".utf8))
    exit(1)
}

let maskImage = CIImage(cvPixelBuffer: observation.pixelBuffer)
let representation = NSBitmapImageRep(ciImage: maskImage)
guard let png = representation.representation(using: .png, properties: [:]) else {
    FileHandle.standardError.write(Data("could not encode mask as PNG\n".utf8))
    exit(1)
}

do {
    try FileManager.default.createDirectory(
        at: outputURL.deletingLastPathComponent(),
        withIntermediateDirectories: true
    )
    try png.write(to: outputURL, options: .atomic)
} catch {
    FileHandle.standardError.write(Data("could not write mask: \(error)\n".utf8))
    exit(1)
}

print("\(CVPixelBufferGetWidth(observation.pixelBuffer))x\(CVPixelBufferGetHeight(observation.pixelBuffer)) -> \(outputURL.path)")
