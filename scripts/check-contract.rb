#!/usr/bin/env ruby
# Temporary contract gate until the Node-based checker lands in packages/contract (S1-001/S1-008).
require "yaml"

ROOT = File.expand_path("..", __dir__)
CONTRACT = File.join(ROOT, "docs/spec/contract/openapi.yaml")

EXPECTED = %w[
  /api/v1/auth/status /api/v1/auth/setup /api/v1/auth/login /api/v1/auth/logout
  /api/v1/auth/me /api/v1/users /api/v1/users/{userId} /api/v1/library/stats /api/v1/library/scan /api/v1/library/paths /api/v1/library/export
  /api/v1/federation /api/v1/federation/grants /api/v1/federation/grants/{grantId} /api/v1/federation/peers
  /api/v1/federation/peers/{peerId} /api/v1/federation/peers/{peerId}/sync /api/v1/federation/catalog
  /api/v1/federation/stream/{trackId} /api/v1/federation/covers/{coverId}
  /api/v1/artists /api/v1/artists/{artistId} /api/v1/albums /api/v1/albums/{albumId}
  /api/v1/artists/{artistId}/overview /api/v1/artists/{artistId}/follow
  /api/v1/artist-follows /api/v1/artist-follows/releases
  /api/v1/annotations/{targetType}/{targetId}
  /api/v1/tracks /api/v1/tracks/{trackId} /api/v1/tracks/{trackId}/favorite /api/v1/tracks/{trackId}/similar /api/v1/tracks/{trackId}/lyrics
  /api/v1/videos /api/v1/videos/{videoId}/stream
  /api/v1/search /api/v1/search/remote /api/v1/facets /api/v1/tags /api/v1/tags/graph
  /api/v1/tags/{tagId} /api/v1/tags/{tagId}/aliases /api/v1/tags/{tagId}/aliases/{alias}
  /api/v1/tags/{tagId}/parents /api/v1/tags/{tagId}/tracks /api/v1/tracks/{trackId}/tags
  /api/v1/albums/{albumId}/tags /api/v1/artists/{artistId}/tags /api/v1/tags/bulk
  /api/v1/playlists /api/v1/playlists/{playlistId} /api/v1/playlists/{playlistId}/items
  /api/v1/playlists/{playlistId}/items/{trackId} /api/v1/playlists/{playlistId}/resolve
  /api/v1/playlists/{playlistId}/freeze /api/v1/playlist-folders /api/v1/playlist-folders/{folderId}
  /api/v1/views /api/v1/views/{viewId} /api/v1/query
  /api/v1/stream/{trackId} /api/v1/download/{trackId} /api/v1/cover/{kind}/{coverId}
  /api/v1/mixes/weekly /api/v1/recommendations /api/v1/discover/search /api/v1/discover/discogs /api/v1/acquisition/requests /api/v1/acquisition/requests/{requestId}
  /api/v1/acquisition/requests/{requestId}/cancel /api/v1/stream/remote/{provider}/{providerId}
  /api/v1/cache /api/v1/scrobbles /api/v1/settings/scrobbling /api/v1/settings/scrobbling/retry /api/v1/settings/scrobblers /api/v1/settings/scrobblers/{pluginId}/{scrobblerId} /api/v1/settings/appearance /api/v1/settings/integrations /api/v1/settings/integrations/lidarr /api/v1/settings/integrations/lastfm /api/v1/settings/integrations/discogs /api/v1/settings/integrations/search /api/v1/settings/integrations/listenbrainz /api/v1/settings/integrations/lyrics /api/v1/settings/subsonic /api/v1/lastfm/auth/start /api/v1/settings/api-tokens /api/v1/settings/api-tokens/{tokenId} /api/v1/settings/security-events /api/v1/settings/security-alerts /api/v1/settings/security-alerts/seen /api/v1/settings/server-key
  /api/v1/lastfm/auth/finish /api/v1/lastfm/connection /api/v1/imports/ytmusic
  /api/v1/imports /api/v1/imports/{importId} /api/v1/jobs /api/v1/jobs/{jobId}
  /api/v1/plugins /api/v1/plugins/{pluginId}/actions/{action}
  /api/v1/shares /api/v1/shares/{shareId} /api/v1/public/shares/{token}
  /api/v1/playback/players /api/v1/playback/offers /api/v1/playback/offers/{offerId}
  /api/v1/playback/offers/{offerId}/request /api/v1/playback/offers/{offerId}/confirmation
  /api/v1/playback/offers/{offerId}/command /api/v1/playback/events
  /api/v1/playback/presence /api/v1/playback/transfers
  /api/v1/rooms /api/v1/rooms/{roomId} /api/v1/room-invitations/{invitationId}
  /api/v1/room-invitations/{invitationId}/acceptance /api/v1/taste-blends
  /api/v1/taste-blends/{blendId} /api/v1/taste-blends/{blendId}/acceptance
  /api/v1/taste-blends/{blendId}/result
  /health /version /openapi.json /share/{token}
].freeze

ROOT_PATHS = %w[/health /version /openapi.json /share/{token}].freeze
MUTATIONS = %w[post put patch delete].freeze

errors = []
warnings = []
doc = begin
  YAML.load_file(CONTRACT)
rescue StandardError => e
  puts "FAIL parse: #{e.message}"
  exit 1
end

errors << "openapi != 3.1.0 (#{doc['openapi']})" unless doc["openapi"] == "3.1.0"
errors << "info.title manquant" if doc.dig("info", "title").to_s.empty?
errors << "info.version manquant" if doc.dig("info", "version").to_s.empty?

paths = doc["paths"] || {}
errors << "paths vide" if paths.empty?

paths.each_key do |path|
  if ROOT_PATHS.include?(path)
    next
  elsif !path.start_with?("/api/v1/")
    errors << "chemin hors /api/v1: #{path}"
  end
end

missing = EXPECTED - paths.keys
extra = paths.keys - EXPECTED
missing.each { |p| errors << "endpoint manquant: #{p}" }
extra.each { |p| warnings << "endpoint non prévu: #{p}" }

operation_ids = []
operation_count = 0
csrf_missing = []
body_mutations_without_problem = []

paths.each do |path, item|
  item.each do |verb, op|
    next unless MUTATIONS.include?(verb) || verb == "get" || verb == "head"
    operation_count += 1
    loc = "#{verb.upcase} #{path}"
    errors << "#{loc}: operationId manquant" if op["operationId"].to_s.empty?
    errors << "#{loc}: tags manquant" if Array(op["tags"]).empty?
    errors << "#{loc}: summary manquant" if op["summary"].to_s.empty?
    operation_ids << op["operationId"]
    responses = op["responses"] || {}
    errors << "#{loc}: aucune réponse 2xx" unless responses.keys.any? { |k| k.to_s.start_with?("2") }
    if MUTATIONS.include?(verb) && !path.start_with?("/api/v1/auth/login", "/api/v1/auth/setup")
      params = (op["parameters"] || []).map { |p| p["name"] || p.dig("$ref") }
      csrf_missing << loc unless params.include?("X-Sonar-CSRF") || params.any? { |n| n.to_s.include?("Csrf") }
    end
    if MUTATIONS.include?(verb)
      has_problem = responses.keys.any? { |k| k.to_s.start_with?("4") }
      body_mutations_without_problem << loc unless has_problem
    end
  end
end

dupes = operation_ids.compact.group_by(&:itself).select { |_, v| v.size > 1 }.keys
dupes.each { |id| errors << "operationId dupliqué: #{id}" }
csrf_missing.each { |loc| warnings << "#{loc}: header X-Sonar-CSRF absent" }
body_mutations_without_problem.each { |loc| warnings << "#{loc}: pas de réponse 4xx" }

refs = []
walk = lambda do |node|
  case node
  when Hash then node.each { |k, v| k == "$ref" && v.is_a?(String) ? refs << v : walk.call(v) }
  when Array then node.each { |v| walk.call(v) }
  end
end
walk.call(doc)

resolve = lambda do |ref|
  return nil unless ref.start_with?("#/")
  ref.sub("#/", "").split("/").reduce(doc) do |acc, part|
    part = part.gsub("~1", "/").gsub("~0", "~")
    acc.is_a?(Hash) ? acc[part] : nil
  end
end

refs.uniq.each { |ref| errors << "réf non résolue: #{ref}" if resolve.call(ref).nil? }

schemas = doc.dig("components", "schemas") || {}
used = refs.select { |r| r.start_with?("#/components/schemas/") }.map { |r| r.split("/").last }.uniq
(schemas.keys - used).each { |s| warnings << "schéma non référencé: #{s}" }

puts "paths=#{paths.size} operations=#{operation_count} schemas=#{schemas.size} refs=#{refs.uniq.size}"
warnings.first(20).each { |w| puts "WARN #{w}" }
unless errors.empty?
  errors.first(40).each { |e| puts "ERROR #{e}" }
  puts "FAIL #{errors.size} erreur(s)"
  exit 1
end
puts "OK contrat valide"
