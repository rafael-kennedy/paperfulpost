from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.quote_object import QuoteObject
from typing import cast

if TYPE_CHECKING:
  from ..models.metadata import Metadata
  from ..models.price import Price





T = TypeVar("T", bound="Quote")



@_attrs_define
class Quote:
    """ 
        Attributes:
            id (str):
            object_ (QuoteObject):
            livemode (bool):
            created (str):
            page_count (int):
            price (Price): Charged at create, in cents. A line stays refundable until its settles_on event. pages settles
                when the first return is received; creation_fee (part of the pages price, not added to it) settles on
                caller_end: a return, a caller cancel or an expiry. outbound_letter (which includes the return envelope and the
                first 3 pages of the document) and outbound_page (each page after those) settle once the letter is mailed;
                attestation when the attestation is done; hold (the first year) and hold_further_year (each further year begun)
                when the original is filed. A release, charged when it is confirmed, adds release and release_postage, which
                settle when staff mail the original. A cancel or an expiry with nothing returned refunds every other line still
                refundable. A request we end (the letter was rejected for mailing, or staff canceled it) refunds every line, the
                creation fee included. amount may differ from quantity times unit_amount (the minimum, and the creation fee
                carved out of pages). total excludes refunded lines.
            metadata (Metadata): Any JSON object up to 4 KB serialized, 5 levels deep and 50 keys. No personal data. On
                signature requests, top-level string values can be filtered on.
     """

    id: str
    object_: QuoteObject
    livemode: bool
    created: str
    page_count: int
    price: Price
    metadata: Metadata
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.metadata import Metadata # noqa: PLC0415
        from ..models.price import Price # noqa: PLC0415
        id = self.id

        object_ = self.object_.value

        livemode = self.livemode

        created = self.created

        page_count = self.page_count

        price = self.price.to_dict()

        metadata = self.metadata.to_dict()


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "id": id,
            "object": object_,
            "livemode": livemode,
            "created": created,
            "page_count": page_count,
            "price": price,
            "metadata": metadata,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.metadata import Metadata # noqa: PLC0415
        from ..models.price import Price # noqa: PLC0415
        d = dict(src_dict)
        id = d.pop("id")

        object_ = QuoteObject(d.pop("object"))




        livemode = d.pop("livemode")

        created = d.pop("created")

        page_count = d.pop("page_count")

        price = Price.from_dict(d.pop("price"))




        metadata = Metadata.from_dict(d.pop("metadata"))




        quote = cls(
            id=id,
            object_=object_,
            livemode=livemode,
            created=created,
            page_count=page_count,
            price=price,
            metadata=metadata,
        )


        quote.additional_properties = d
        return quote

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
