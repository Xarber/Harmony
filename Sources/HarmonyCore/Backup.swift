// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
public struct LibraryMetadataBackup: Codable, Sendable {
    public var schemaVersion = 1
    public var project = "it.xarber.harmony"
    public var exportedAt = Date()
    public var tracks: [Track]
    public var playlists: [Playlist]
    public init(tracks: [Track], playlists: [Playlist]) { self.tracks = tracks; self.playlists = playlists }
}
extension LibraryStore {
    public func exportMetadata() throws -> Data {
        var values = try tracks(limit: 100_000)
        for index in values.indices { values[index].artworkPath = nil }
        return try JSONEncoder().encode(LibraryMetadataBackup(tracks: values, playlists: playlists()))
    }
    public func restoreMetadata(_ data: Data) throws -> Int {
        guard data.count <= 50_000_000 else { throw HarmonyError.invalid("Backup exceeds 50 MB.") }
        let backup = try JSONDecoder().decode(LibraryMetadataBackup.self, from: data)
        guard backup.schemaVersion == 1, backup.project == "it.xarber.harmony", backup.tracks.count <= 100_000,
              Set(backup.tracks.map(\.id)).count == backup.tracks.count,
              Set(backup.playlists.map(\.id)).count == backup.playlists.count,
              backup.tracks.allSatisfy({ !$0.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) else { throw HarmonyError.invalid("Invalid backup schema or duplicate identifiers.") }
        // Validate every record before changing the database. Managed paths never come from a backup.
        return try restoreValidatedMetadata(backup)
    }
    public func clearHistory() throws { try resetHistory() }
}

public struct AccountLibrarySnapshot: Codable, Sendable {
    public struct Media: Codable, Sendable {
        public var trackID: UUID
        public var kind: String
        public var name: String
        public var sha256: String
        public var fileID: UUID
        public var size: Int
        public init(trackID: UUID, kind: String, name: String, sha256: String, fileID: UUID, size: Int) {
            self.trackID = trackID; self.kind = kind; self.name = name; self.sha256 = sha256
            self.fileID = fileID; self.size = size
        }
    }
    public var schemaVersion = 1
    public var project = "it.xarber.harmony.native"
    public var library: LibraryMetadataBackup
    public var lyrics: [UUID: LyricsDocument]
    public var ideas: IdeasExport
    public var playback: PlaybackQueue?
    public var theme: String
    public var media: [Media] = []
}

extension LibraryStore {
    public func accountSnapshot(theme: String) throws -> AccountLibrarySnapshot {
        let library = try JSONDecoder().decode(LibraryMetadataBackup.self, from: exportMetadata())
        var documents: [UUID: LyricsDocument] = [:]
        for track in library.tracks { documents[track.id] = try lyrics(for: track.id) }
        return AccountLibrarySnapshot(library: library, lyrics: documents, ideas: IdeasExport(ideas: try ideas()),
            playback: try state(PlaybackQueue.self, key: "playback"), theme: theme)
    }

    public func restoreAccountSnapshot(_ snapshot: AccountLibrarySnapshot) throws {
        guard snapshot.schemaVersion == 1, snapshot.project == "it.xarber.harmony.native",
              ["system","light","dark"].contains(snapshot.theme),
              snapshot.media.allSatisfy({ ["audio","artwork"].contains($0.kind) && $0.size > 0 && $0.sha256.range(of:"^[a-f0-9]{64}$",options:.regularExpression) != nil }) else {
            throw HarmonyError.invalid("Invalid Harmony account backup.")
        }
        _ = try snapshot.ideas.validated()
        _ = try restoreMetadata(JSONEncoder().encode(snapshot.library))
        for (id, document) in snapshot.lyrics where try track(id) != nil && lyrics(for:id) == nil {
            try saveLyrics(document, for:id)
        }
        _ = try importIdeas(snapshot.ideas)
        if try state(PlaybackQueue.self,key:"playback") == nil, let playback = snapshot.playback {
            try setState(playback,key:"playback")
        }
    }
}
