// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import HarmonyCore

@MainActor
enum AccountLibraryBackup {
    private static let prefix = "harmony-native-backup-"

    static func save(model: AppModel, progress: (String) -> Void) async throws {
        guard !model.isQA, let store = model.store, let binding = model.account.profile?.binding else {
            throw HarmonyError.invalid("Sign in to back up your personal library.")
        }
        var snapshot = try await store.accountSnapshot(theme:model.appearance)
        let remote = try await model.account.appFiles(binding:binding)
        var byHash: [String: AccountClient.StoredFile] = [:]
        for file in remote where file.name.hasPrefix("harmony-media-") || file.name.hasPrefix("harmony-audio-") {
            byHash[file.sha256] = file
        }
        for (index,track) in snapshot.library.tracks.enumerated() {
            progress("Saving track \(index+1) of \(snapshot.library.tracks.count)…")
            for file in try await store.files(for:track.id) {
                let source = try await store.managedURL(file.relativePath)
                snapshot.media.append(try await saveMedia(source, trackID:track.id, kind:"audio",
                    name:file.originalName, account:model.account, binding:binding, existing:&byHash))
            }
            if let source = model.artwork[track.id] {
                snapshot.media.append(try await saveMedia(source, trackID:track.id, kind:"artwork",
                    name:"Artwork.image", account:model.account, binding:binding, existing:&byHash))
            }
        }
        let temporary = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:temporary) }
        try JSONEncoder().encode(snapshot).write(to:temporary,options:.atomic)
        let stamp = ISO8601DateFormatter().string(from:Date()).replacingOccurrences(of:":",with:"-")
        _ = try await model.account.upload(temporary,name:prefix+stamp+".json",binding:binding)
    }

    private static func saveMedia(_ source: URL, trackID: UUID, kind: String, name: String,
                                  account: AccountClient, binding: String,
                                  existing: inout [String: AccountClient.StoredFile]) async throws -> AccountLibrarySnapshot.Media {
        let hash = try LibraryStore.digest(source)
        let size = try source.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? 0
        let id: UUID
        if let file = existing[hash], file.size == size {
            id = file.id
        } else {
            id = try await account.upload(source,name:"harmony-media-"+hash,binding:binding)
            existing[hash] = AccountClient.StoredFile(id:id,name:"harmony-media-"+hash,size:size,sha256:hash)
        }
        return AccountLibrarySnapshot.Media(trackID:trackID,kind:kind,name:name,sha256:hash,fileID:id,size:size)
    }

    static func restore(model: AppModel, progress: (String) -> Void) async throws {
        guard !model.isQA, let store = model.store, let binding = model.account.profile?.binding else {
            throw HarmonyError.invalid("Sign in to restore your personal library.")
        }
        let files = try await model.account.appFiles(binding:binding)
        guard let latest = files.filter({ $0.name.hasPrefix(prefix) && $0.name.hasSuffix(".json") })
            .max(by:{$0.name<$1.name}) else { throw HarmonyError.invalid("No native backup exists yet.") }
        guard latest.size <= 50_000_000 else { throw HarmonyError.invalid("Backup manifest is too large.") }
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:false)
        defer { try? FileManager.default.removeItem(at:directory) }
        let manifest = directory.appendingPathComponent("manifest.json")
        try await model.account.download(latest,to:manifest,binding:binding)
        guard try LibraryStore.digest(manifest) == latest.sha256 else { throw HarmonyError.invalid("Backup integrity check failed.") }
        let snapshot = try JSONDecoder().decode(AccountLibrarySnapshot.self,from:Data(contentsOf:manifest))
        try await store.restoreAccountSnapshot(snapshot)
        let byID = Dictionary(files.map{($0.id,$0)},uniquingKeysWith:{first,_ in first})
        for (index,media) in snapshot.media.enumerated() {
            progress("Restoring media \(index+1) of \(snapshot.media.count)…")
            let local = try await store.files(for:media.trackID)
            if media.kind == "audio", local.contains(where:{$0.sha256==media.sha256}) { continue }
            if media.kind == "artwork", try await store.track(media.trackID)?.artworkPath != nil { continue }
            guard let descriptor = byID[media.fileID], descriptor.size == media.size, descriptor.sha256 == media.sha256 else {
                throw HarmonyError.invalid("A backup media file is unavailable.")
            }
            let ext = media.kind == "artwork" ? "image" : URL(fileURLWithPath:media.name).pathExtension.lowercased()
            guard media.kind == "artwork" || !CodecRegistry.requiresConversion(ext) else {
                throw HarmonyError.invalid("Unsupported backup recording format.")
            }
            let destination = directory.appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
            try await model.account.download(descriptor,to:destination,binding:binding)
            try await store.restoreAccountMedia(media,from:destination)
            try FileManager.default.removeItem(at:destination)
        }
        model.appearance = snapshot.theme
        await model.reload()
    }
}
