from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.price_currency import PriceCurrency
from typing import cast

if TYPE_CHECKING:
  from ..models.price_lines_item import PriceLinesItem





T = TypeVar("T", bound="Price")



@_attrs_define
class Price:
    """ Charged at create, in cents. A line stays refundable until its settles_on event. pages settles when the first return
    is received; creation_fee (part of the pages price, not added to it) settles on caller_end: a return, a caller
    cancel or an expiry. outbound_letter (which includes the return envelope and the first 3 pages of the document) and
    outbound_page (each page after those) settle once the letter is mailed; attestation when the attestation is done;
    hold (the first year) and hold_further_year (each further year begun) when the original is filed. A release, charged
    when it is confirmed, adds release and release_postage, which settle when staff mail the original. A cancel or an
    expiry with nothing returned refunds every other line still refundable. A request we end (the letter was rejected
    for mailing, or staff canceled it) refunds every line, the creation fee included. amount may differ from quantity
    times unit_amount (the minimum, and the creation fee carved out of pages). total excludes refunded lines.

        Attributes:
            currency (PriceCurrency):
            total (int):
            lines (list[PriceLinesItem]):
     """

    currency: PriceCurrency
    total: int
    lines: list[PriceLinesItem]
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.price_lines_item import PriceLinesItem # noqa: PLC0415
        currency = self.currency.value

        total = self.total

        lines = []
        for lines_item_data in self.lines:
            lines_item = lines_item_data.to_dict()
            lines.append(lines_item)




        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "currency": currency,
            "total": total,
            "lines": lines,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.price_lines_item import PriceLinesItem # noqa: PLC0415
        d = dict(src_dict)
        currency = PriceCurrency(d.pop("currency"))




        total = d.pop("total")

        lines = []
        _lines = d.pop("lines")
        for lines_item_data in (_lines):
            lines_item = PriceLinesItem.from_dict(lines_item_data)



            lines.append(lines_item)


        price = cls(
            currency=currency,
            total=total,
            lines=lines,
        )


        price.additional_properties = d
        return price

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
