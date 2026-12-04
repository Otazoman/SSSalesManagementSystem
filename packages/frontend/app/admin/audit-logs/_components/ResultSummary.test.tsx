// TSK-019: ResultSummary のテスト(検索結果の該当件数を表示するか)
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ResultSummary } from "./ResultSummary";

describe("ResultSummary", () => {
  it("該当ログ件数のラベルと件数を表示する", () => {
    render(<ResultSummary count={42} />);
    expect(screen.getByText(/該当ログ件数/)).toBeInTheDocument();
    expect(screen.getByText("42")).toBeInTheDocument();
  });

  it("件数0でも0件として表示する", () => {
    render(<ResultSummary count={0} />);
    expect(screen.getByText("0")).toBeInTheDocument();
  });
});
