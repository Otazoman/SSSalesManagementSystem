import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import type { ReactElement } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PartnerDeliveryDestinationsModal } from "./PartnerDeliveryDestinationsModal";
import {
  partnerDeliveryDestinationFixture,
  partnerDeliveryDestinationListFixture,
  registerPartnerDeliveryDestinationFixture,
} from "../_test-support/partner-delivery-destination-api-fixtures";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderWithSwr(ui: ReactElement) {
  return render(ui, { wrapper: SwrTestWrapper });
}

describe("PartnerDeliveryDestinationsModal", () => {
  it("マウント時に納品先一覧を取得して表示する", async () => {
    const fetchSpy = vi.fn(async () =>
      jsonResponse(
        partnerDeliveryDestinationListFixture([
          partnerDeliveryDestinationFixture({
            id: "DD-1",
            partnerId: "PARTNER-1",
            name: "東京支店",
            postalCode: "100-0001",
            address: "東京都千代田区千代田1-1",
            phone: "03-1234-5678",
            memo: null,
            status: "active",
          }),
        ]),
      ),
    );
    vi.stubGlobal("fetch", fetchSpy);

    renderWithSwr(
      <PartnerDeliveryDestinationsModal
        partnerId="PARTNER-1"
        partnerName="取引先1"
        canCreate
        canDelete
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByText("東京支店")).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining("/api/partner-delivery-destinations?partnerId=PARTNER-1"),
      expect.anything(),
    );
  });

  it("納品先を登録すると一覧が更新される", async () => {
    const user = userEvent.setup();
    let registered = false;
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      const u = url.toString();
      if (u.includes("/api/partner-delivery-destinations") && init?.method === "POST") {
        registered = true;
        return jsonResponse(registerPartnerDeliveryDestinationFixture("DD-2"));
      }
      if (u.includes("/api/partner-delivery-destinations")) {
        return jsonResponse(
          registered
            ? partnerDeliveryDestinationListFixture([
                partnerDeliveryDestinationFixture({
                  id: "DD-1",
                  partnerId: "PARTNER-1",
                  name: "大阪支店",
                  postalCode: null,
                  address: null,
                  phone: null,
                  memo: null,
                  status: "active",
                }),
              ])
            : partnerDeliveryDestinationListFixture([]),
        );
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchSpy);

    renderWithSwr(
      <PartnerDeliveryDestinationsModal
        partnerId="PARTNER-1"
        partnerName="取引先1"
        canCreate
        canDelete
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("登録済みの納品先がありません。")).toBeInTheDocument(),
    );

    await user.type(screen.getByPlaceholderText("納品先名(必須)"), "大阪支店");
    await user.click(screen.getByRole("button", { name: "＋ 納品先を追加" }));

    expect(await screen.findByText("納品先を登録しました")).toBeInTheDocument();
  });

  it("✕ボタンでonCloseが呼ばれる", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(partnerDeliveryDestinationListFixture([]))));
    const onClose = vi.fn();

    renderWithSwr(
      <PartnerDeliveryDestinationsModal
        partnerId="PARTNER-1"
        partnerName="取引先1"
        canCreate
        canDelete
        onClose={onClose}
      />,
    );
    await user.click(screen.getByRole("button", { name: "ダイアログを閉じる" }));

    expect(onClose).toHaveBeenCalled();
  });
});

// BUG-112: 承認待ち(temporary)の納品先は「承認待ち」と出し、無効化・削除の操作を出さない
describe("PartnerDeliveryDestinationsModal: 承認待ちの納品先", () => {
  it("承認待ちの納品先は承認待ちと出し、操作のボタンを出さない", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          partnerDeliveryDestinationListFixture([
            partnerDeliveryDestinationFixture({
              id: "DD-T",
              partnerId: "PARTNER-1",
              name: "申請中の支店",
              postalCode: null,
              address: null,
              phone: null,
              memo: null,
              status: "temporary",
            }),
          ]),
        ),
      ),
    );
    renderWithSwr(
      <PartnerDeliveryDestinationsModal partnerId="PARTNER-1" partnerName="取引先1" canCreate canDelete onClose={vi.fn()} />,
    );

    expect(await screen.findByText("申請中の支店")).toBeInTheDocument();
    expect(screen.getByText("承認待ち")).toBeInTheDocument();
    expect(screen.queryByText("無効化")).not.toBeInTheDocument();
    expect(screen.queryByText("完全に削除")).not.toBeInTheDocument();
  });
});

// TSK-020: 追加は登録、無効化・削除は削除の権限で出す
describe("PartnerDeliveryDestinationsModal: 画面の権限", () => {
  it("登録・削除の権限が無い時は、追加の欄と無効化のボタンを出さない", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify([{ id: "DD-1", partnerId: "PARTNER-1", name: "東京支店", postalCode: null, address: null, phone: null, status: "active" }]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    renderWithSwr(
      <PartnerDeliveryDestinationsModal partnerId="PARTNER-1" partnerName="取引先1" canCreate={false} canDelete={false} onClose={vi.fn()} />,
    );
    expect(await screen.findByText("東京支店")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /納品先を追加/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "無効化" })).not.toBeInTheDocument();
  });
});
