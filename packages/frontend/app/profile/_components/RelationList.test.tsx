// TSK-019: RelationList のテスト(読込中・未設定時の表示と、所属組織×ロールの一覧・admin用の配色)
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { RelationList } from "./RelationList";
import type { BelongRelation } from "../_types";

describe("RelationList", () => {
  it("読込中は検証中の表示を出し、一覧は出さない", () => {
    render(<RelationList loading userRelations={[]} />);

    expect(screen.getByText("所属マトリックスの整合性を検証中...")).toBeInTheDocument();
    expect(screen.queryByText("未設定")).not.toBeInTheDocument();
  });

  it("所属がない場合は未設定の案内を出す", () => {
    render(<RelationList loading={false} userRelations={[]} />);

    expect(
      screen.getByText("所属組織およびシステム権限ロールが設定されていません(未設定)。"),
    ).toBeInTheDocument();
  });

  it("所属組織→ロール名の組を表示する", () => {
    const relations = [
      { departmentName: "営業部", roleId: "sales", roleName: "営業担当" },
    ] as unknown as BelongRelation[];

    render(<RelationList loading={false} userRelations={relations} />);

    expect(screen.getByText("営業部")).toBeInTheDocument();
    expect(screen.getByText("営業担当")).toBeInTheDocument();
    expect(screen.getByText("➔")).toBeInTheDocument();
  });

  it("roleIdがadminのロールは赤系、それ以外はインディゴ系の配色にする", () => {
    const relations = [
      { departmentName: "本社", roleId: "admin", roleName: "管理者" },
      { departmentName: "営業部", roleId: "sales", roleName: "営業担当" },
    ] as unknown as BelongRelation[];

    render(<RelationList loading={false} userRelations={relations} />);

    expect(screen.getByText("管理者").className).toContain("bg-rose-50");
    expect(screen.getByText("営業担当").className).toContain("bg-indigo-50");
  });
});
