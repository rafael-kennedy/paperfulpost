from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.custody_timeline_object import CustodyTimelineObject
from typing import cast

if TYPE_CHECKING:
  from ..models.custody_event import CustodyEvent





T = TypeVar("T", bound="CustodyTimeline")



@_attrs_define
class CustodyTimeline:
    """ 
        Attributes:
            object_ (CustodyTimelineObject):
            signature_request (str):
            livemode (bool):
            events (list[CustodyEvent]):
            receipt (None | str): Traceability accounts only: the signed receipt (a compact JWS), once the request is final.
            receipt_addenda (list[str]): Signed addenda for entries after the receipt, oldest first.
     """

    object_: CustodyTimelineObject
    signature_request: str
    livemode: bool
    events: list[CustodyEvent]
    receipt: None | str
    receipt_addenda: list[str]
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.custody_event import CustodyEvent # noqa: PLC0415
        object_ = self.object_.value

        signature_request = self.signature_request

        livemode = self.livemode

        events = []
        for events_item_data in self.events:
            events_item = events_item_data.to_dict()
            events.append(events_item)



        receipt: None | str
        receipt = self.receipt

        receipt_addenda = self.receipt_addenda




        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "object": object_,
            "signature_request": signature_request,
            "livemode": livemode,
            "events": events,
            "receipt": receipt,
            "receipt_addenda": receipt_addenda,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.custody_event import CustodyEvent # noqa: PLC0415
        d = dict(src_dict)
        object_ = CustodyTimelineObject(d.pop("object"))




        signature_request = d.pop("signature_request")

        livemode = d.pop("livemode")

        events = []
        _events = d.pop("events")
        for events_item_data in (_events):
            events_item = CustodyEvent.from_dict(events_item_data)



            events.append(events_item)


        def _parse_receipt(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        receipt = _parse_receipt(d.pop("receipt"))


        receipt_addenda = cast(list[str], d.pop("receipt_addenda"))


        custody_timeline = cls(
            object_=object_,
            signature_request=signature_request,
            livemode=livemode,
            events=events,
            receipt=receipt,
            receipt_addenda=receipt_addenda,
        )


        custody_timeline.additional_properties = d
        return custody_timeline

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
