// SPDX-License-Identifier: AGPL-3.0-only
import AuthenticationServices
import CryptoKit
import Foundation
import Observation
import Security
#if os(iOS)
import UIKit
#else
import AppKit
#endif

@MainActor
@Observable final class AccountClient: NSObject, ASWebAuthenticationPresentationContextProviding {
    struct Profile: Decodable {
        let signedIn: Bool
        let name: String?
        let username: String?
        let clientID: String?
        let binding: String?
        let picture: String?
        let verified: Bool?
        let administrator: Bool?
        let files: Bool?
    }

    private struct Start: Decodable {
        let id: String
        let location: URL
    }

    private struct Pickup: Decodable {
        let session: String
        let remember: Bool
    }

    private enum Failure: LocalizedError {
        case message(String)
        var errorDescription: String? {
            switch self { case .message(let text): text }
        }
    }

    private let origin = URL(string: "https://harmony.xcenter.it")!
    private let service = "it.xarber.harmony.account-session"
    private let network: URLSession
    private var token: String?
    private var sheet: ASWebAuthenticationSession?
    private var browserAttempt: String?
    private var canceled = false
    private(set) var profile: Profile?
    private(set) var pictureData: Data?
    private(set) var working = false

    override init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.timeoutIntervalForRequest = 15
        network = URLSession(configuration: configuration)
        super.init()
        var saved: CFTypeRef?
        var query = keychainQuery
        query[kSecReturnData as String] = true
        if SecItemCopyMatching(query as CFDictionary, &saved) == errSecSuccess, let data = saved as? Data {
            token = String(data: data, encoding: .utf8)
        }
    }

    private var keychainQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service, kSecAttrAccount as String: "session"]
    }

    private func persist(_ value: String?) throws {
        if let value {
            let attributes = [kSecValueData as String: Data(value.utf8)]
            var status = SecItemUpdate(keychainQuery as CFDictionary, attributes as CFDictionary)
            if status == errSecItemNotFound {
                var item = keychainQuery
                item.merge(attributes) { _, new in new }
                item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
                status = SecItemAdd(item as CFDictionary, nil)
            }
            guard status == errSecSuccess else { throw Failure.message("Could not save your account session.") }
        } else {
            let status = SecItemDelete(keychainQuery as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else {
                throw Failure.message("Could not remove your saved account session.")
            }
        }
    }

    private func makeRequest(_ path: String, method: String = "GET", data: Data? = nil, revision: Int? = nil, binding: String? = nil) -> URLRequest {
        var request = URLRequest(url: URL(string: "/api/account" + path, relativeTo: origin)!)
        request.httpMethod = method
        request.httpBody = data
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if data != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let revision { request.setValue("\"\(revision)\"", forHTTPHeaderField: "If-Match") }
        if let binding { request.setValue(binding, forHTTPHeaderField: "X-Harmony-Session") }
        return request
    }

    private func request(_ path: String, method: String = "GET", data: Data? = nil, revision: Int? = nil, binding: String? = nil) async throws -> (Data, Int) {
        let request = makeRequest(path, method: method, data: data, revision: revision, binding: binding)
        let (body, response) = try await network.data(for: request)
        guard let response = response as? HTTPURLResponse, response.url?.host == origin.host else {
            throw Failure.message("Harmony account service unavailable.")
        }
        let status = response.statusCode
        if (200..<300).contains(status) || (status == 404 && method == "GET" && path.hasPrefix("/sync/")) {
            return (body, status)
        }
        if status == 409 || status == 412 { throw Failure.message("The account copy changed. Read it again before saving.") }
        throw Failure.message("X-Center ID could not complete this action (\(status)).")
    }

    func reload() async throws {
        let data = try await request("").0
        let info = try JSONDecoder().decode(Profile.self, from: data)
        if !info.signedIn, token != nil {
            token = nil
            try persist(nil)
        }
        pictureData = nil
        profile = info
        let session = token
        if info.signedIn, info.picture == "/api/account/avatar",
           let picture = try? await request("/avatar").0, token == session {
            pictureData = picture
        }
    }

    func connect(files: Bool = false) async throws {
        guard !working else { return }
        working = true
        canceled = false
        defer {
            browserAttempt = nil
            sheet?.cancel()
            sheet = nil
            working = false
        }
        var random = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, random.count, &random) == errSecSuccess else {
            throw Failure.message("Could not start secure sign-in.")
        }
        let verifier = Self.base64URL(Data(random))
        let challenge = Self.base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
        let data = try JSONSerialization.data(withJSONObject: ["challenge": challenge, "files": files])
        let start = try JSONDecoder().decode(Start.self, from: await request("/native/start", method: "POST", data: data).0)
        guard start.location.scheme == "https", start.location.host == origin.host,
              start.location.path == "/api/account/native/browser" else {
            throw Failure.message("Unexpected sign-in address.")
        }
        let proof = try JSONEncoder().encode(["id": start.id, "verifier": verifier])
        if canceled {
            _ = try? await request("/native/cancel", method: "POST", data: proof)
            return
        }
        #if os(macOS)
        guard NSWorkspace.shared.open(start.location) else {
            _ = try? await request("/native/cancel", method: "POST", data: proof)
            throw Failure.message("The secure browser could not open.")
        }
        #else
        browserAttempt = start.id
        let session = ASWebAuthenticationSession(url: start.location, callbackURLScheme: nil) { [weak self] _, _ in
            Task { @MainActor in
                guard let self, self.browserAttempt == start.id else { return }
                self.canceled = true
            }
        }
        session.presentationContextProvider = self
        sheet = session
        guard session.start() else {
            _ = try? await request("/native/cancel", method: "POST", data: proof)
            throw Failure.message("The secure browser could not open.")
        }
        #endif

        let clock = ContinuousClock()
        let deadline = clock.now + .seconds(300)
        while !canceled && clock.now < deadline {
            try await Task.sleep(for: .seconds(2))
            if canceled { break }
            let (response, status) = try await request("/native/pickup", method: "POST", data: proof)
            if status == 202 { continue }
            let pickup = try JSONDecoder().decode(Pickup.self, from: response)
            token = pickup.session
            try persist(pickup.remember ? pickup.session : nil)
            try await reload()
            return
        }
        _ = try? await request("/native/cancel", method: "POST", data: proof)
        if !canceled { throw Failure.message("Sign-in timed out. Try again.") }
    }

    func cancelSignIn() {
        canceled = true
        sheet?.cancel()
    }

    func signOut() async throws {
        _ = try await request("/logout", method: "POST")
        token = nil
        profile = nil
        pictureData = nil
        try persist(nil)
    }

    func read(_ record: String) async throws -> (data: Data, revision: Int)? {
        let (body, status) = try await request("/sync/" + record)
        if status == 404 { return nil }
        guard let object = try JSONSerialization.jsonObject(with: body) as? [String: Any],
              let data = object["data"], let revision = object["revision"] as? Int else {
            throw Failure.message("The account copy is invalid.")
        }
        return try (JSONSerialization.data(withJSONObject: data), revision)
    }

    func save(_ data: Data, record: String, revision: Int) async throws {
        guard data.count <= 59_000 else { throw Failure.message("This account copy exceeds the 59 KB record limit.") }
        _ = try await request("/sync/" + record, method: "PUT", data: data, revision: revision)
    }

    func saveFile(_ url: URL, name: String) async throws {
        guard let binding = profile?.binding, profile?.files == true else { throw Failure.message("Enable X-Center Files first.") }
        _ = try await upload(url, name: name, global: true, binding: binding)
    }

    struct StoredFile: Codable {
        let id: UUID
        let name: String
        let size: Int
        let sha256: String
    }
    private struct FilePage: Decodable {
        let files: [StoredFile]
        let nextCursor: UUID?
    }
    private struct Transfer: Decodable {
        let id: UUID
        let chunkSize: Int
    }
    private struct Receipt: Decodable { let id: UUID }
    private struct Progress: Decodable { let received: Int }

    func appFiles(binding: String) async throws -> [StoredFile] {
        var files: [StoredFile] = []
        var cursor: UUID?
        repeat {
            let path = "/app-files" + (cursor.map { "?cursor=" + $0.uuidString.lowercased() } ?? "")
            let page = try JSONDecoder().decode(FilePage.self, from: await request(path, binding: binding).0)
            files.append(contentsOf: page.files)
            guard files.count <= 100_000, page.nextCursor == nil || page.nextCursor != cursor else {
                throw Failure.message("X-Center ID file list is too large.")
            }
            cursor = page.nextCursor
        } while cursor != nil
        return files
    }

    func upload(_ url: URL, name: String, global: Bool = false, binding: String) async throws -> UUID {
        let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size > 0 && size <= 2_000_000_000 else { throw Failure.message("File size is unsupported.") }
        let path = global ? "/global-files/uploads" : "/app-files/uploads"
        let data = try JSONSerialization.data(withJSONObject: ["name":name,"size":size])
        let transfer = try JSONDecoder().decode(Transfer.self, from: await request(path, method:"POST", data:data, binding:binding).0)
        let route = path + "/" + transfer.id.uuidString.lowercased()
        do {
            guard (1...524288).contains(transfer.chunkSize) else { throw Failure.message("Invalid upload chunk size.") }
            let file = try FileHandle(forReadingFrom: url)
            defer { try? file.close() }
            var position = 0
            while position < size {
                try Task.checkCancellation()
                let length = min(transfer.chunkSize,size-position)
                guard let bytes = try file.read(upToCount:length), bytes.count == length else { throw Failure.message("File changed during backup.") }
                let chunk = try JSONSerialization.data(withJSONObject:["position":position,"content":bytes.base64EncodedString()])
                let progress = try JSONDecoder().decode(Progress.self, from: await request(route,method:"PUT",data:chunk,binding:binding).0)
                position += length
                guard progress.received == position else { throw Failure.message("Unexpected upload position.") }
            }
            let receipt = try JSONDecoder().decode(Receipt.self, from: await request(route,method:"POST",data:Data("{}".utf8),binding:binding).0)
            guard receipt.id == transfer.id else { throw Failure.message("Invalid upload receipt.") }
            return receipt.id
        } catch {
            _ = try? await request(route,method:"DELETE",binding:binding)
            throw error
        }
    }

    func download(_ file: StoredFile, to destination: URL, binding: String) async throws {
        var request = makeRequest("/app-files/" + file.id.uuidString.lowercased(), binding:binding)
        request.timeoutInterval = 300
        let (temporary, response) = try await network.download(for:request)
        defer { try? FileManager.default.removeItem(at:temporary) }
        guard let response = response as? HTTPURLResponse, response.statusCode == 200, response.url?.host == origin.host,
              try temporary.resourceValues(forKeys:[.fileSizeKey]).fileSize == file.size else {
            throw Failure.message("Private account file unavailable.")
        }
        try FileManager.default.moveItem(at:temporary,to:destination)
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        #if os(iOS)
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first ?? ASPresentationAnchor()
        #else
        NSApplication.shared.keyWindow ?? ASPresentationAnchor()
        #endif
    }

    private static func base64URL(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
