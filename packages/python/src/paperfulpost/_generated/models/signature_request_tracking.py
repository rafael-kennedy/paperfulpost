from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from typing import cast

if TYPE_CHECKING:
  from ..models.signature_request_tracking_outbound_type_0 import SignatureRequestTrackingOutboundType0





T = TypeVar("T", bound="SignatureRequestTracking")



@_attrs_define
class SignatureRequestTracking:
    """ 
        Attributes:
            outbound (None | SignatureRequestTrackingOutboundType0): The outbound letter's journey, oldest first, for mail
                deliveries; null for others. Test mode letters report no events.
     """

    outbound: None | SignatureRequestTrackingOutboundType0
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.signature_request_tracking_outbound_type_0 import SignatureRequestTrackingOutboundType0 # noqa: PLC0415
        outbound: dict[str, Any] | None
        if isinstance(self.outbound, SignatureRequestTrackingOutboundType0):
            outbound = self.outbound.to_dict()
        else:
            outbound = self.outbound


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "outbound": outbound,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.signature_request_tracking_outbound_type_0 import SignatureRequestTrackingOutboundType0 # noqa: PLC0415
        d = dict(src_dict)
        def _parse_outbound(data: object) -> None | SignatureRequestTrackingOutboundType0:
            if data is None:
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                outbound_type_0 = SignatureRequestTrackingOutboundType0.from_dict(data)



                return outbound_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(None | SignatureRequestTrackingOutboundType0, data)

        outbound = _parse_outbound(d.pop("outbound"))


        signature_request_tracking = cls(
            outbound=outbound,
        )


        signature_request_tracking.additional_properties = d
        return signature_request_tracking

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
