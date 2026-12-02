import { describe, it, expect } from "vitest";
import { buildDocumentFormData } from "./build-document-form-data";

describe("buildDocumentFormData", () => {
  it("JSON を先に入れ、選んだファイルを files[名前] で続けて入れる", () => {
    const a = new File(["a"], "a.pdf");
    const b = new File(["b"], "b.png");
    const fd = buildDocumentFormData("orderData", { id: 1 }, { "a.pdf": a, "b.png": b });
    expect(fd.get("orderData")).toBe('{"id":1}');
    expect((fd.get("files[a.pdf]") as File).name).toBe("a.pdf");
    expect((fd.get("files[b.png]") as File).name).toBe("b.png");
    expect(Array.from(fd.keys())).toEqual(["orderData", "files[a.pdf]", "files[b.png]"]);
  });

  it("ファイルが無ければ JSON だけ", () => {
    const fd = buildDocumentFormData("requisitionData", { x: null }, {});
    expect(Array.from(fd.keys())).toEqual(["requisitionData"]);
  });
});
