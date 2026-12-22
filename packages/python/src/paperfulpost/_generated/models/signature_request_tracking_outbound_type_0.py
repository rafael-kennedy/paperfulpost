from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.signature_request_tracking_outbound_type_0_carrier import SignatureRequestTrackingOutboundType0Carrier
from typing import cast

if TYPE_CHECKING:
  from ..models.signature_request_tracking_outbound_type_0_events_item import SignatureRequestTrackingOutboundType0EventsItem





T = TypeVar("T", bound="SignatureRequestTrackingOutboundType0")



@_attrs_define
class SignatureRequestTrackingOutboundType0:
    """ The outbound letter's journey, oldest first, for mail deliveries; null for others. Test mode letters report no
    events.

        Attributes:
            carrier (SignatureRequestTrackingOutboundType0Carrier):
            events (list[SignatureRequestTrackingOutboundType0EventsItem]):
     """

    carrier: SignatureRequestTrackingOutboundType0Carrier
    events: list[SignatureRequestTrackingOutboundType0EventsItem]
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.signature_request_tracking_outbound_type_0_events_item import SignatureRequestTrackingOutboundType0EventsItem # noqa: PLC0415
        carrier = self.carrier.value

        events = []
        for events_item_data in self.events:
            events_item = events_item_data.to_dict()
            events.append(events_item)




        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "carrier": carrier,
            "events": events,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.signature_request_tracking_outbound_type_0_events_item import SignatureRequestTrackingOutboundType0EventsItem # noqa: PLC0415
        d = dict(src_dict)
        carrier = SignatureRequestTrackingOutboundType0Carrier(d.pop("carrier"))




        events = []
        _events = d.pop("events")
        for events_item_data in (_events):
            events_item = SignatureRequestTrackingOutboundType0EventsItem.from_dict(events_item_data)



            events.append(events_item)


        signature_request_tracking_outbound_type_0 = cls(
            carrier=carrier,
            events=events,
        )


        signature_request_tracking_outbound_type_0.additional_properties = d
        return signature_request_tracking_outbound_type_0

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
