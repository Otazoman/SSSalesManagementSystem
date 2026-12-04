// TSK-019: TaskPreviewRow のテスト(承認フロー表示の有無による出し分けと、プレビューへの値の受け渡し)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { TaskPreviewRow } from "./TaskPreviewRow";

const mockWorkflowTimeline = vi.fn();
vi.mock("../../_shared/WorkflowTimeline", () => ({
  WorkflowTimeline: (props: unknown) => {
    mockWorkflowTimeline(props);
    return <div data-testid="workflow-timeline" />;
  },
}));

const mockPreviewRenderer = vi.fn();
vi.mock("../../_shared/PreviewRenderer", () => ({
  PreviewRenderer: (props: unknown) => {
    mockPreviewRenderer(props);
    return <div data-testid="preview-renderer" />;
  },
}));

vi.mock("../../_shared/OpenDocumentLink", () => ({
  OpenDocumentLink: ({ targetId }: { targetId: string }) => (
    <a data-testid="open-document-link" href={`/doc/${targetId}`}>
      原本を開く
    </a>
  ),
}));

const BASE_TASK = {
  logId: "L-1",
  targetType: "purchase_order",
  targetId: "PO-0001",
  applicantDepartmentId: "D-1",
  previewData: { amount: 1000 },
  displayNames: { amount: "金額" },
};

function getEligibleApprovers() {
  return "承認者候補";
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("TaskPreviewRow", () => {
  it("承認フロー進行(flowProgress)があるときだけタイムラインを表示し、部門IDを渡す", () => {
    const task = {
      ...BASE_TASK,
      flowProgress: [{ layer: 1, status: "PENDING" }],
    } as unknown as Parameters<typeof TaskPreviewRow>[0]["task"];

    render(<TaskPreviewRow task={task} getEligibleApprovers={getEligibleApprovers} />);

    expect(screen.getByTestId("workflow-timeline")).toBeInTheDocument();
    const props = mockWorkflowTimeline.mock.calls[0][0] as Record<string, unknown>;
    expect(props.applicantDepartmentId).toBe("D-1");
    expect(props.getEligibleApprovers).toBe(getEligibleApprovers);
  });

  it("flowProgressが空または無いときはタイムラインを出さない", () => {
    const { unmount } = render(
      <TaskPreviewRow
        task={{ ...BASE_TASK, flowProgress: [] } as unknown as Parameters<typeof TaskPreviewRow>[0]["task"]}
        getEligibleApprovers={getEligibleApprovers}
      />,
    );
    expect(screen.queryByTestId("workflow-timeline")).not.toBeInTheDocument();
    unmount();

    render(
      <TaskPreviewRow
        task={BASE_TASK as unknown as Parameters<typeof TaskPreviewRow>[0]["task"]}
        getEligibleApprovers={getEligibleApprovers}
      />,
    );
    expect(screen.queryByTestId("workflow-timeline")).not.toBeInTheDocument();
  });

  it("申請内容のプレビューに対象種別・データ・表示名を渡し、原本リンクを出す", () => {
    render(
      <TaskPreviewRow
        task={BASE_TASK as unknown as Parameters<typeof TaskPreviewRow>[0]["task"]}
        getEligibleApprovers={getEligibleApprovers}
      />,
    );

    expect(screen.getByText("📝 申請内容のプレビュー")).toBeInTheDocument();
    expect(screen.getByTestId("open-document-link")).toHaveAttribute("href", "/doc/PO-0001");
    const props = mockPreviewRenderer.mock.calls[0][0] as Record<string, unknown>;
    expect(props).toMatchObject({
      targetType: "purchase_order",
      mode: "task",
      newData: { amount: 1000 },
      displayNames: { amount: "金額" },
    });
  });
});
