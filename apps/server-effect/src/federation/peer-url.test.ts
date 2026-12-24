import { describe, expect, test } from "vitest";
import { normalizePeerUrl } from "./peer-url.ts";

describe("normalizePeerUrl", () => {
  test("accepts the allowed http targets and https everywhere", () => {
    expect(normalizePeerUrl("http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
    expect(normalizePeerUrl("http://10.0.0.5/music/")).toBe("http://10.0.0.5/music");
    expect(normalizePeerUrl("http://172.16.4.2")).toBe("http://172.16.4.2");
    expect(normalizePeerUrl("http://192.168.1.20")).toBe("http://192.168.1.20");
    expect(normalizePeerUrl("http://169.254.10.2")).toBe("http://169.254.10.2");
    expect(normalizePeerUrl("http://100.64.0.1")).toBe("http://100.64.0.1");
    expect(normalizePeerUrl("http://100.127.255.254")).toBe("http://100.127.255.254");
    expect(normalizePeerUrl("http://[::1]:3000/")).toBe("http://[::1]:3000");
    expect(normalizePeerUrl("http://[fe80::1]/base/")).toBe("http://[fe80::1]/base");
    expect(normalizePeerUrl("http://[fd12:3456::1]/")).toBe("http://[fd12:3456::1]");
    expect(normalizePeerUrl("http://macbook")).toBe("http://macbook");
    expect(normalizePeerUrl("http://macbook.local:8080/")).toBe("http://macbook.local:8080");
    expect(normalizePeerUrl("http://pc.lan")).toBe("http://pc.lan");
    expect(normalizePeerUrl("http://pc.home.arpa")).toBe("http://pc.home.arpa");
    expect(normalizePeerUrl("http://pc.ts.net")).toBe("http://pc.ts.net");
    expect(normalizePeerUrl("https://music.example.com/")).toBe("https://music.example.com");
    expect(normalizePeerUrl("https://music.example.com/sonar/")).toBe(
      "https://music.example.com/sonar",
    );
  });

  test("rejects public http and malformed addresses", () => {
    expect(normalizePeerUrl("http://8.8.8.8")).toBeNull();
    expect(normalizePeerUrl("http://example.com")).toBeNull();
    expect(normalizePeerUrl("http://100.128.0.1")).toBeNull();
    expect(normalizePeerUrl("http://100.63.255.255")).toBeNull();
    expect(normalizePeerUrl("http://172.32.0.1")).toBeNull();
    expect(normalizePeerUrl("http://[2001:db8::1]")).toBeNull();
    expect(normalizePeerUrl("http://pc.example.com:8080")).toBeNull();
    expect(normalizePeerUrl("ftp://127.0.0.1")).toBeNull();
    expect(normalizePeerUrl("not a url")).toBeNull();
    expect(normalizePeerUrl("")).toBeNull();
  });

  test("rejects credentials, query, fragment and normalises trailing slash", () => {
    expect(normalizePeerUrl("http://user:pass@127.0.0.1:3000")).toBeNull();
    expect(normalizePeerUrl("http://user@127.0.0.1:3000")).toBeNull();
    expect(normalizePeerUrl("http://127.0.0.1:3000/?a=1")).toBeNull();
    expect(normalizePeerUrl("http://127.0.0.1:3000/?")).toBeNull();
    expect(normalizePeerUrl("http://127.0.0.1:3000/#frag")).toBeNull();
    expect(normalizePeerUrl("http://127.0.0.1:3000/music///")).toBe("http://127.0.0.1:3000/music");
    expect(normalizePeerUrl("http://[::1]:3000/base/")).toBe("http://[::1]:3000/base");
  });
});
