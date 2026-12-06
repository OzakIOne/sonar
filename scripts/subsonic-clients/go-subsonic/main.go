package main

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"time"

	"github.com/supersonic-app/go-subsonic/subsonic"
)

var failures []string
var passes int

func record(mode, name string, ok bool, detail string) {
	status := "PASS"
	if !ok {
		status = "FAIL"
		failures = append(failures, fmt.Sprintf("[%s] %s %s", mode, name, detail))
	} else {
		passes++
	}
	fmt.Printf("%s [%s] %s %s\n", status, mode, name, detail)
}

func errDetail(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

func probe(data []byte) (string, error) {
	file, err := os.CreateTemp("", "go-smoke-*")
	if err != nil {
		return "", err
	}
	defer os.Remove(file.Name())
	_, writeErr := file.Write(data)
	closeErr := file.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		return "", err
	}
	out, err := exec.Command("ffprobe", "-v", "error", "-show_entries", "stream=codec_name:format=format_name", "-of", "csv=p=0", file.Name()).Output()
	if err != nil {
		return "", err
	}
	decode := exec.Command("ffmpeg", "-v", "error", "-i", file.Name(), "-f", "null", "-")
	stderr, err := decode.CombinedOutput()
	if err != nil || len(strings.TrimSpace(string(stderr))) > 0 {
		return "", fmt.Errorf("decode: %v %s", err, stderr)
	}
	return strings.ReplaceAll(strings.TrimSpace(string(out)), "\n", " "), nil
}

func streamCheck(mode string, client *subsonic.Client, name, id string, params map[string]string, wantCodec string) {
	body, err := client.Stream(id, params)
	if err != nil {
		record(mode, name, false, errDetail(err))
		return
	}
	defer body.Close()
	data, err := io.ReadAll(body)
	if err != nil {
		record(mode, name, false, errDetail(err))
		return
	}
	codecs, err := probe(data)
	record(mode, name, err == nil && strings.Contains(codecs, wantCodec), fmt.Sprintf("%dB %s %s", len(data), codecs, errDetail(err)))
}

func exercise(mode string, client *subsonic.Client, username string) {
	ping, err := client.Ping()
	record(mode, "ping", err == nil && ping.Status == "ok" && ping.OpenSubsonic && ping.ServerError == nil, fmt.Sprintf("%+v %s", ping, errDetail(err)))
	license, err := client.GetLicense()
	record(mode, "getLicense", err == nil && license != nil && license.Valid, errDetail(err))
	extensions, err := client.GetOpenSubsonicExtensions()
	record(mode, "getOpenSubsonicExtensions", err == nil && len(extensions) >= 3, fmt.Sprintf("%d %s", len(extensions), errDetail(err)))
	folders, err := client.GetMusicFolders()
	record(mode, "getMusicFolders", err == nil && len(folders) == 1 && folders[0].ID == 1, errDetail(err))
	artists, err := client.GetArtists(nil)
	var artistIDs []string
	if err == nil {
		for _, index := range artists.Index {
			for _, artist := range index.Artist {
				artistIDs = append(artistIDs, artist.ID)
			}
		}
	}
	record(mode, "getArtists", err == nil && len(artistIDs) > 0, fmt.Sprintf("%d %s", len(artistIDs), errDetail(err)))
	if len(artistIDs) == 0 {
		return
	}
	albums, err := client.GetAlbumList2("alphabeticalByName", map[string]string{"size": "50"})
	record(mode, "getAlbumList2 alphabeticalByName", err == nil && len(albums) > 0, fmt.Sprintf("%d %s", len(albums), errDetail(err)))
	if len(albums) == 0 {
		return
	}
	createdOK := true
	for _, album := range albums {
		if album.Created.IsZero() || album.Name == "" || album.SongCount == 0 {
			createdOK = false
		}
	}
	record(mode, "albumID3 created parses as xsd:dateTime", createdOK, albums[0].Created.String())
	for _, listType := range []string{"newest", "random", "frequent", "recent", "alphabeticalByArtist", "starred", "highest"} {
		_, err := client.GetAlbumList2(listType, map[string]string{"size": "5"})
		record(mode, "getAlbumList2 "+listType, err == nil, errDetail(err))
	}
	_, err = client.GetAlbumList2("byYear", map[string]string{"fromYear": "2100", "toYear": "1900"})
	record(mode, "getAlbumList2 byYear", err == nil, errDetail(err))
	legacy, err := client.GetAlbumList("newest", map[string]string{"size": "5"})
	record(mode, "getAlbumList newest", err == nil && len(legacy) > 0 && legacy[0].IsDir, errDetail(err))
	artist, err := client.GetArtist(artistIDs[0])
	record(mode, "getArtist", err == nil && artist.Name != "", errDetail(err))
	var flacAlbum, coverAlbum *subsonic.AlbumID3
	var songs []*subsonic.Child
	for _, candidate := range albums {
		album, err := client.GetAlbum(candidate.ID)
		record(mode, "getAlbum "+candidate.Name, err == nil && len(album.Song) > 0, errDetail(err))
		if err != nil {
			continue
		}
		for _, song := range album.Song {
			if song.Suffix == "flac" && flacAlbum == nil {
				flacAlbum = album
			}
		}
		if album.CoverArt != "" && coverAlbum == nil {
			coverAlbum = album
		}
		songs = append(songs, album.Song...)
	}
	if len(songs) == 0 {
		return
	}
	song, err := client.GetSong(songs[0].ID)
	record(mode, "getSong", err == nil && song.Title != "" && song.Duration > 0 && !song.Created.IsZero() && !song.IsDir, errDetail(err))
	if song != nil {
		record(mode, "child genres/artists", len(song.Artists) > 0, fmt.Sprintf("genre=%q artists=%d", song.Genre, len(song.Artists)))
	}
	search, err := client.Search3("night", nil)
	record(mode, "search3", err == nil && (len(search.Song)+len(search.Album)+len(search.Artist)) > 0, errDetail(err))
	all, err := client.Search3("\"\"", map[string]string{"songCount": "500"})
	record(mode, "search3 sync all", err == nil && len(all.Song) == len(songs), fmt.Sprintf("%d/%d %s", lenSongs(all), len(songs), errDetail(err)))
	random, err := client.GetRandomSongs(map[string]string{"size": "3"})
	record(mode, "getRandomSongs", err == nil && len(random) > 0, errDetail(err))
	genres, err := client.GetGenres()
	record(mode, "getGenres", err == nil && len(genres) > 0 && genres[0].Name != "", fmt.Sprintf("%d %s", len(genres), errDetail(err)))
	if len(genres) > 0 {
		byGenre, err := client.GetSongsByGenre(genres[0].Name, nil)
		record(mode, "getSongsByGenre", err == nil && len(byGenre) > 0, errDetail(err))
		_, err = client.GetAlbumList2("byGenre", map[string]string{"genre": genres[0].Name})
		record(mode, "getAlbumList2 byGenre", err == nil, errDetail(err))
	}
	indexes, err := client.GetIndexes(nil)
	record(mode, "getIndexes", err == nil && len(indexes.Index) > 0, errDetail(err))
	directory, err := client.GetMusicDirectory(albums[0].ID)
	record(mode, "getMusicDirectory album", err == nil && len(directory.Child) > 0, errDetail(err))
	if coverAlbum != nil {
		img, err := client.GetCoverArt(coverAlbum.CoverArt, map[string]string{"size": "64"})
		size := image.Point{}
		if img != nil {
			size = img.Bounds().Size()
		}
		record(mode, "getCoverArt decodes", err == nil && size.X > 0, fmt.Sprintf("%v %s", size, errDetail(err)))
	} else {
		record(mode, "getCoverArt decodes", false, "no album with coverArt")
	}
	target := songs[0]
	if flacAlbum != nil {
		target = flacAlbum.Song[0]
	}
	streamCheck(mode, client, "stream original "+target.Suffix, target.ID, nil, "")
	streamCheck(mode, client, "stream maxBitRate=96", target.ID, map[string]string{"maxBitRate": "96"}, "aac")
	streamCheck(mode, client, "stream format=opus", target.ID, map[string]string{"format": "opus", "maxBitRate": "96"}, "opus")
	streamCheck(mode, client, "stream format=mp3", target.ID, map[string]string{"format": "mp3"}, "aac")
	lyrics, err := client.GetLyricsBySongId(target.ID)
	record(mode, "getLyricsBySongId", err == nil && lyrics != nil, errDetail(err))
	err = client.Star(subsonic.StarParameters{SongIDs: []string{target.ID}})
	record(mode, "star", err == nil, errDetail(err))
	starred, err := client.GetStarred2(nil)
	found := false
	if err == nil {
		for _, s := range starred.Song {
			if s.ID == target.ID && !s.Starred.IsZero() {
				found = true
			}
		}
	}
	record(mode, "getStarred2 contains starred song", found, errDetail(err))
	err = client.Unstar(subsonic.StarParameters{SongIDs: []string{target.ID}})
	record(mode, "unstar", err == nil, errDetail(err))
	err = client.Scrobble(target.ID, map[string]string{"submission": "false"})
	record(mode, "scrobble now playing", err == nil, errDetail(err))
	err = client.Scrobble(target.ID, map[string]string{"submission": "true", "time": fmt.Sprint(time.Now().UnixMilli())})
	record(mode, "scrobble submission", err == nil, errDetail(err))
	user, err := client.Get("getUser", map[string]string{"username": username})
	record(mode, "getUser", err == nil && user.User != nil && user.User.Username == username, errDetail(err))
	_, err = client.GetSong("00000000-0000-0000-0000-000000000000")
	record(mode, "getSong unknown -> 70", err != nil && strings.Contains(err.Error(), "#70"), errDetail(err))
	if len(songs) < 3 {
		record(mode, "playlists", false, "the library needs at least three tracks")
		return
	}
	name := "go-smoke-" + mode
	created, err := client.CreatePlaylist(map[string]string{"name": name, "songId": songs[0].ID})
	record(mode, "createPlaylist (GET)", err == nil && created != nil && created.ID != "" && !created.Created.IsZero(), errDetail(err))
	if created == nil {
		return
	}
	err = client.UpdatePlaylistTracks(created.ID, []string{songs[1].ID, songs[len(songs)-1].ID}, []int{0})
	record(mode, "updatePlaylist tracks (POST form)", err == nil, errDetail(err))
	err = client.UpdatePlaylist(created.ID, map[string]string{"name": name + "-renamed", "comment": "go smoke"})
	record(mode, "updatePlaylist name", err == nil, errDetail(err))
	playlist, err := client.GetPlaylist(created.ID)
	ok := err == nil && playlist.Name == name+"-renamed" && playlist.Comment == "go smoke" && len(playlist.Entry) == 2 && playlist.Entry[0].ID == songs[1].ID
	record(mode, "getPlaylist reflects update", ok, errDetail(err))
	err = client.CreatePlaylistWithTracks([]string{songs[0].ID}, map[string]string{"playlistId": created.ID})
	record(mode, "createPlaylist replace (POST form)", err == nil, errDetail(err))
	lists, err := client.GetPlaylists(nil)
	record(mode, "getPlaylists", err == nil && len(lists) > 0, errDetail(err))
	err = client.DeletePlaylist(created.ID)
	record(mode, "deletePlaylist", err == nil, errDetail(err))

	artistInfo2, err := client.GetArtistInfo2(artistIDs[0], nil)
	record(mode, "getArtistInfo2", err == nil && artistInfo2 != nil, errDetail(err))
	albumInfo2, err := client.GetAlbumInfo2(albums[0].ID)
	record(mode, "getAlbumInfo2", err == nil && albumInfo2 != nil, errDetail(err))
	_, err = client.GetSimilarSongs2(artistIDs[0], nil)
	record(mode, "getSimilarSongs2", err == nil, errDetail(err))
	_, err = client.GetTopSongs(albums[0].Artist, nil)
	record(mode, "getTopSongs", err == nil, errDetail(err))
	err = client.SetRating(songs[0].ID, 4)
	record(mode, "setRating", err == nil, errDetail(err))
	_ = client.SetRating(songs[0].ID, 0)
	err = client.Scrobble(songs[0].ID, map[string]string{"submission": "false"})
	record(mode, "scrobble nowPlaying", err == nil, errDetail(err))
	nowPlaying, err := client.GetNowPlaying()
	record(mode, "getNowPlaying", err == nil && len(nowPlaying) >= 1, errDetail(err))
	err = client.SavePlayQueue([]string{songs[0].ID}, map[string]string{"current": songs[0].ID, "position": "1500"})
	record(mode, "savePlayQueue", err == nil, errDetail(err))
	pq, err := client.GetPlayQueue()
	record(mode, "getPlayQueue", err == nil && pq != nil && pq.Current == songs[0].ID, errDetail(err))
	err = client.SavePlayQueueByIndex([]string{songs[0].ID, songs[1].ID}, map[string]string{"currentIndex": "1", "position": "2500"})
	record(mode, "savePlayQueueByIndex", err == nil, errDetail(err))
	pqIdx, err := client.GetPlayQueueByIndex()
	record(mode, "getPlayQueueByIndex", err == nil && pqIdx != nil && pqIdx.CurrentIndex == 1, errDetail(err))
	_ = client.SavePlayQueue([]string{}, nil)
	share, err := client.CreateShare(songs[0].ID, map[string]string{"description": "go-share"})
	record(mode, "createShare", err == nil && share != nil && share.ID != "", errDetail(err))
	if share != nil {
		shares, err := client.GetShares()
		record(mode, "getShares", err == nil && len(shares) >= 1, errDetail(err))
		err = client.UpdateShare(share.ID, map[string]string{"description": "go-share-2"})
		record(mode, "updateShare", err == nil, errDetail(err))
		err = client.DeleteShare(share.ID)
		record(mode, "deleteShare", err == nil, errDetail(err))
	}
	scan, err := client.GetScanStatus()
	record(mode, "getScanStatus", err == nil && scan != nil && scan.Count >= 1, errDetail(err))
	_, err = client.GetInternetRadioStations()
	record(mode, "getInternetRadioStations", err == nil, errDetail(err))
	users, err := client.GetUsers()
	record(mode, "getUsers", err == nil && len(users) >= 1, errDetail(err))
}

func lenSongs(result *subsonic.SearchResult3) int {
	if result == nil {
		return 0
	}
	return len(result.Song)
}

type apiKeyTransport struct {
	apiKey string
}

func (t apiKeyTransport) rewrite(values url.Values) url.Values {
	for _, name := range []string{"u", "p", "t", "s"} {
		values.Del(name)
	}
	values.Set("apiKey", t.apiKey)
	return values
}

func (t apiKeyTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	clone := request.Clone(request.Context())
	clone.URL.RawQuery = t.rewrite(clone.URL.Query()).Encode()
	if request.Body != nil && request.Method == http.MethodPost {
		body, err := io.ReadAll(request.Body)
		if err != nil {
			return nil, err
		}
		form, err := url.ParseQuery(string(body))
		if err != nil {
			return nil, err
		}
		encoded := t.rewrite(form).Encode()
		clone.Body = io.NopCloser(strings.NewReader(encoded))
		clone.ContentLength = int64(len(encoded))
	}
	return http.DefaultTransport.RoundTrip(clone)
}

func newClient(base, user string, useJSON, passwordAuth bool) *subsonic.Client {
	return &subsonic.Client{
		Client:       &http.Client{Timeout: 60 * time.Second},
		BaseUrl:      base,
		User:         user,
		ClientName:   "go-subsonic-smoke",
		UseJSON:      useJSON,
		PasswordAuth: passwordAuth,
	}
}

func main() {
	base := os.Getenv("SUBSONIC_BASE_URL")
	owner := os.Getenv("SUBSONIC_OWNER")
	ownerPassword := os.Getenv("SUBSONIC_OWNER_PASSWORD")
	loginPassword := os.Getenv("SUBSONIC_OWNER_LOGIN_PASSWORD")
	type mode struct {
		name         string
		useJSON      bool
		passwordAuth bool
		password     string
	}
	modes := []mode{
		{"xml-token", false, false, ownerPassword},
		{"xml-p", false, true, ownerPassword},
		{"xml-enc", false, true, "enc:" + hex.EncodeToString([]byte(ownerPassword))},
		{"json-token", true, false, ownerPassword},
		{"json-p", true, true, ownerPassword},
	}
	for _, m := range modes {
		client := newClient(base, owner, m.useJSON, m.passwordAuth)
		err := client.Authenticate(m.password)
		record(m.name, "authenticate", err == nil, errDetail(err))
		if err != nil {
			continue
		}
		exercise(m.name, client, owner)
	}
	for _, useJSON := range []bool{false, true} {
		name := "xml-apiKey"
		if useJSON {
			name = "json-apiKey"
		}
		client := newClient(base, "", useJSON, true)
		client.Client.Transport = apiKeyTransport{apiKey: ownerPassword}
		err := client.Authenticate("ignored")
		record(name, "authenticate", err == nil, errDetail(err))
		if err == nil {
			exercise(name, client, owner)
		}
	}
	if loginPassword != "" {
		client := newClient(base, owner, false, true)
		err := client.Authenticate(loginPassword)
		record("xml-login-p", "authenticate with login password", err == nil, errDetail(err))
		token := newClient(base, owner, false, false)
		err = token.Authenticate(loginPassword)
		record("xml-login-token", "token with login password refused", err != nil, errDetail(err))
	}
	wrong := newClient(base, owner, false, false)
	err := wrong.Authenticate("not-the-password")
	record("errors", "wrong password refused", errors.Is(err, subsonic.ErrAuthenticationFailure), errDetail(err))
	summary, _ := json.Marshal(map[string]int{"passed": passes, "failed": len(failures)})
	fmt.Println(string(summary))
	for _, failure := range failures {
		fmt.Println("FAILED", failure)
	}
	if len(failures) > 0 {
		os.Exit(1)
	}
}
