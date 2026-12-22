from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset







T = TypeVar("T", bound="SignatureRequestTrackingOutboundType0EventsItem")



@_attrs_define
class SignatureRequestTrackingOutboundType0EventsItem:
    """ 
        Attributes:
            type_ (str): mailed, in_transit, in_local_area, re-routed, processed_for_delivery, delivered or
                returned_to_sender.
            occurred (str):
     """

    type_: str
    occurred: str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        type_ = self.type_

        occurred = self.occurred


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "type": type_,
            "occurred": occurred,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        type_ = d.pop("type")

        occurred = d.pop("occurred")

        signature_request_tracking_outbound_type_0_events_item = cls(
            type_=type_,
            occurred=occurred,
        )


        signature_request_tracking_outbound_type_0_events_item.additional_properties = d
        return signature_request_tracking_outbound_type_0_events_item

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
